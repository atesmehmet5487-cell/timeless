/**
 * Bulut deposunun iki cihaz arasındaki davranışı.
 *
 * Gerçek Firestore yerine, onun yazma kurallarını taklit eden bellek içi bir
 * sahte kullanılır: `merge: true` yalnızca verilen alanları günceller (eksik
 * alan eski değerini korur), `deleteField()` alanı siler, merge'siz yazma
 * belgeyi baştan yazar. Telefon ve bilgisayar aynı sahte veritabanını
 * paylaşan iki ayrı depo nesnesidir.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOverride } from '../domain/schedule';
import { DEFAULT_SETTINGS, type Occurrence, type Payment } from '../domain/types';
import { applyUndo, findOverride, paymentStamp } from '../domain/undo';

type Data = Record<string, unknown>;
const DELETE = Symbol('deleteField');

const fake = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  listeners: new Set<{ prefix: string; fire: () => void }>(),
  /** Kaçıncı toplu yazma hata versin (0 = hiçbiri). */
  failCommit: 0,
  commits: 0,
}));

function notify(path: string) {
  for (const listener of fake.listeners) {
    if (path === listener.prefix || path.startsWith(`${listener.prefix}/`)) listener.fire();
  }
}

vi.mock('./cloud', () => ({ cloudDb: () => ({}), currentTeamId: () => 'uid-1' }));

vi.mock('firebase/firestore', () => {
  const write = (path: string, value: Data, options?: { merge?: boolean }) => {
    const next: Data = options?.merge ? { ...fake.docs.get(path) } : {};
    for (const [key, item] of Object.entries(value)) {
      if (item === DELETE) delete next[key];
      else next[key] = item;
    }
    fake.docs.set(path, next);
    notify(path);
  };
  const snapshotOf = (path: string) => ({
    exists: () => fake.docs.has(path),
    data: () => fake.docs.get(path),
    metadata: { hasPendingWrites: false },
  });
  const listOf = (path: string) => ({
    docs: [...fake.docs.entries()]
      .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
      .map(([, value]) => ({ data: () => value })),
    metadata: { hasPendingWrites: false },
  });
  return {
    collection: (_db: unknown, path: string) => ({ path, kind: 'collection' }),
    doc: (_db: unknown, path: string, id: string) => ({ path: `${path}/${id}`, kind: 'doc' }),
    deleteField: () => DELETE,
    getDoc: async (ref: { path: string }) => snapshotOf(ref.path),
    getDocs: async (ref: { path: string }) => listOf(ref.path),
    setDoc: async (ref: { path: string }, value: Data, options?: { merge?: boolean }) =>
      write(ref.path, value, options),
    writeBatch: () => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { path: string }, value: Data, options?: { merge?: boolean }) =>
          ops.push(() => write(ref.path, value, options)),
        delete: (ref: { path: string }) =>
          ops.push(() => {
            fake.docs.delete(ref.path);
            notify(ref.path);
          }),
        update: (ref: { path: string }, value: Data) =>
          ops.push(() => write(ref.path, value, { merge: true })),
        commit: async () => {
          if (++fake.commits === fake.failCommit) throw new Error('unavailable');
          if (ops.length > 500) throw new Error('500 işlem sınırı');
          ops.forEach((op) => op());
        },
      };
    },
    runTransaction: async (_db: unknown, run: (tx: unknown) => Promise<unknown>) =>
      run({
        get: async (ref: { path: string }) => snapshotOf(ref.path),
        set: (ref: { path: string }, value: Data) => write(ref.path, value),
      }),
    onSnapshot: (
      ref: { path: string; kind: string },
      next: (snapshot: { metadata: { hasPendingWrites: boolean } }) => void,
    ) => {
      const listener = {
        prefix: ref.path,
        fire: () => next(ref.kind === 'doc' ? snapshotOf(ref.path) : listOf(ref.path)),
      };
      fake.listeners.add(listener);
      return () => fake.listeners.delete(listener);
    },
  };
});

const { FirestoreRepository } = await import('./repo.firestore');

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'p1',
    title: 'Ziraat kart',
    amount: 1500,
    currency: 'TRY',
    category: 'kart',
    iban: 'TR330006100519786457841326',
    note: 'Son gün 15',
    recurrence: { type: 'monthly', day: 15, from: '2026-09-01' },
    monthEndPolicy: 'clampToLastDay',
    weekendPolicy: 'none',
    remindDaysBefore: 0,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    ...overrides,
  };
}

/** Deponun okuduğu hâliyle, o günün satırı. */
async function occurrenceOn(repo: InstanceType<typeof FirestoreRepository>, p: Payment) {
  const override = (await repo.listOverrides()).find((o) => o.paymentId === p.id);
  return {
    paymentId: p.id,
    payment: p,
    originalDate: '2026-09-15',
    date: '2026-09-15',
    status: override?.status ?? 'pending',
    overdue: false,
    override,
  } satisfies Occurrence;
}

describe('bulut eşitlemesi (telefon ↔ bilgisayar)', () => {
  let phone: InstanceType<typeof FirestoreRepository>;
  let computer: InstanceType<typeof FirestoreRepository>;

  beforeEach(() => {
    fake.docs.clear();
    fake.listeners.clear();
    fake.failCommit = 0;
    fake.commits = 0;
    phone = new FirestoreRepository();
    computer = new FirestoreRepository();
  });

  it('telefonda eklenen kayıt bilgisayarda okunur', async () => {
    await phone.savePayment(payment());
    expect((await computer.listPayments()).map((p) => p.title)).toEqual(['Ziraat kart']);
  });

  it('düzenlemede silinen not, IBAN ve tutar öbür cihazda da silinir', async () => {
    const original = payment();
    await phone.savePayment(original);
    const { note: _note, iban: _iban, amount: _amount, ...rest } = original;
    await computer.savePayment({ ...rest, note: undefined, iban: undefined, amount: undefined });

    const [onPhone] = await phone.listPayments();
    expect(onPhone.note).toBeUndefined();
    expect(onPhone.iban).toBeUndefined();
    expect(onPhone.amount).toBeUndefined();
  });

  it('arşivden çıkarılan kayıt öbür cihazda da listeye döner', async () => {
    await phone.savePayment(payment({ archivedAt: '2026-09-10T10:00:00.000Z' }));
    await computer.savePayment(payment({ archivedAt: undefined }));
    expect(await phone.listPayments()).toHaveLength(1);
  });

  it('ödendi → işaret kaldır → yeniden ödendi: son işaret kalır', async () => {
    const p = payment();
    await phone.savePayment(p);

    await phone.saveOverride(makeOverride(await occurrenceOn(phone, p), { status: 'paid' }));
    const paid = await occurrenceOn(computer, p);
    expect(paid.status).toBe('paid');

    await computer.deleteOverride(paid.override!.id);
    expect((await occurrenceOn(phone, p)).status).toBe('pending');

    await phone.saveOverride(makeOverride(await occurrenceOn(phone, p), { status: 'paid' }));
    expect((await occurrenceOn(computer, p)).status).toBe('paid');
  });

  it('ertelenen kalem ödendi yapılınca ertelendiği gün saklanır', async () => {
    const p = payment();
    await phone.savePayment(p);
    await phone.saveOverride(
      makeOverride(await occurrenceOn(phone, p), { status: 'deferred', deferredTo: '2026-09-20' }),
    );
    await computer.saveOverride(makeOverride(await occurrenceOn(computer, p), { status: 'paid' }));

    const [override] = await phone.listOverrides();
    expect(override.status).toBe('paid');
    expect(override.deferredTo).toBe('2026-09-20');
  });

  it('kategori adı ve silinen kategoriler öbür cihaza geçer', async () => {
    const settings = await computer.getSettings();
    await computer.saveSettings({
      ...settings,
      categoryNames: { cari: 'Tedarikçiler' },
      hiddenCategories: ['kira'],
    });
    const onPhone = await phone.getSettings();
    expect(onPhone.categoryNames).toEqual({ cari: 'Tedarikçiler' });
    expect(onPhone.hiddenCategories).toEqual(['kira']);
  });

  it('uygulama açıkken öbür cihazdaki değişiklik haber verir', async () => {
    vi.useFakeTimers();
    try {
      const changed = vi.fn();
      const stop = computer.watch(changed);
      vi.advanceTimersByTime(1000);
      changed.mockClear(); // açılıştaki ilk okuma sayılmaz

      await phone.savePayment(payment());
      vi.advanceTimersByTime(1000);
      expect(changed).toHaveBeenCalledTimes(1);

      stop();
      await phone.savePayment(payment({ title: 'Değişti' }));
      vi.advanceTimersByTime(1000);
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sıra numarası yazılırken kaydın geri kalanı değişmez', async () => {
    await phone.savePayment(payment());
    await computer.setNumbers([{ id: 'p1', no: 7 }]);
    expect(await phone.getPayment('p1')).toEqual(payment({ no: 7 }));
  });

  it('kasa öbür cihazda görünür, ikinci bir kasa üzerine yazamaz', async () => {
    const { createVault, openSecret, openVault, sealSecret } = await import('./vault');
    const secret = { title: 'e-Devlet', username: '', password: 'gizli', note: '' };
    const { meta, key } = await createVault('kasa-şifrem');
    await phone.vault.saveMeta(meta);
    await phone.vault.saveEntry(await sealSecret(key, secret));

    const seen = await computer.vault.read();
    expect(seen.meta).toEqual(meta);
    const opened = await openVault(seen.meta!, 'kasa-şifrem');
    expect(await openSecret(opened!, seen.entries[0])).toEqual(secret);

    const other = await createVault('başka-kasa');
    await expect(computer.vault.saveMeta(other.meta)).rejects.toThrow('zaten bir kasa var');

    await computer.vault.clear();
    expect(await phone.vault.read()).toEqual({ meta: null, entries: [] });
  });

  it('geri al: bulutta ödendi, erteleme ve silme eski hâline döner', async () => {
    const p = payment();
    await phone.savePayment(p);
    const find = () => findOverride(phone, 'p1', '2026-09-15');
    const base = { kind: 'override' as const, label: '', paymentId: 'p1', originalDate: '2026-09-15' };

    await phone.saveOverride(makeOverride(await occurrenceOn(phone, p), { status: 'paid' }));
    const paid = await find();
    expect(await applyUndo(phone, { ...base, before: undefined, after: paid!.updatedAt })).toBe(true);
    expect(await computer.listOverrides()).toEqual([]);

    await phone.saveOverride(paid!);
    await phone.deleteOverride(paid!.id);
    expect(await applyUndo(phone, { ...base, before: paid, after: undefined })).toBe(true);
    expect((await computer.listOverrides())[0].status).toBe('paid');

    await phone.trashPayment('p1');
    const after = paymentStamp((await phone.getPayment('p1'))!);
    const entry = { kind: 'payment' as const, label: '', paymentId: 'p1', before: p, after, gone: true };
    expect(await applyUndo(phone, entry)).toBe(true);
    expect(await computer.listPayments()).toEqual([p]);
  });

  describe('yedek geri yükleme', () => {
    const bigBackup = async () => ({
      version: 1 as const,
      exportedAt: '2026-12-26T07:00:00.000Z',
      payments: Array.from({ length: 1000 }, (_, i) => payment({ id: `y${i}` })),
      overrides: [
        makeOverride(await occurrenceOn(phone, payment({ id: 'y0' })), { status: 'paid' }),
      ],
      contacts: [],
      settings: await phone.getSettings(),
    });

    it('500 sınırını aşan yedeğin tamamı yazılır', async () => {
      await phone.importAll(await bigBackup(), 'merge');
      expect(await computer.listPayments()).toHaveLength(1000);
      expect(await computer.listOverrides()).toHaveLength(1);
    });

    it.each([1, 2, 3])('%i. parça yüklenemezse hata verir, eski kayıtlar durur', async (part) => {
      await phone.savePayment(payment({ id: 'eski' }));
      const backup = await bigBackup();
      fake.failCommit = part;
      await expect(phone.importAll(backup, 'replace')).rejects.toThrow('tamamlanamadı');
      expect(await computer.getPayment('eski')).toBeDefined();
    });

    it('yerine koy: yedekte olmayan kayıt ve işaretler silinir', async () => {
      const old = payment({ id: 'eski' });
      const kept = payment({ id: 'y1' });
      for (const p of [old, kept]) {
        await phone.savePayment(p);
        await phone.saveOverride(makeOverride(await occurrenceOn(phone, p), { status: 'paid' }));
      }
      await phone.importAll(await bigBackup(), 'replace');
      expect(await computer.getPayment('eski')).toBeUndefined();
      expect(await computer.listPayments()).toHaveLength(1000);
      expect((await computer.listOverrides()).map((o) => o.paymentId)).toEqual(['y0']);
    });

    it('birleştir: yedekte olmayan kayıt ve işaret kalır', async () => {
      const old = payment({ id: 'eski' });
      await phone.savePayment(old);
      await phone.saveOverride(makeOverride(await occurrenceOn(phone, old), { status: 'paid' }));
      await phone.importAll(await bigBackup(), 'merge');
      expect(await computer.listPayments()).toHaveLength(1001);
      expect(await computer.listOverrides()).toHaveLength(2);
    });
  });
});

describe('bulutta geçmiş temizliği', () => {
  it('500 kayıttan fazlasını temizler, kaldırılmış işareti geri getirmez', async () => {
    const { FirestoreRepository } = await import('./repo.firestore');
    fake.docs.clear();
    const repo = new FirestoreRepository();
    const old = (id: string) => ({
      id: `${id}_2026-01-05`,
      paymentId: id,
      originalDate: '2026-01-05',
      status: 'paid' as const,
      paidAt: '2026-01-05T10:00:00.000Z',
      updatedAt: '2026-01-05T10:00:00.000Z',
    });
    for (let i = 0; i < 600; i++) await repo.saveOverride(old(`p${i}`));
    await repo.saveOverride(old('kalkan'));
    await repo.deleteOverride('kalkan_2026-01-05');

    fake.commits = 0;
    expect(await repo.purgeOverridesBefore('2026-06-01')).toBe(600);
    expect(fake.commits).toBe(2);
    const left = await repo.listOverrides();
    expect(left).toHaveLength(600);
    expect(left.every((o) => o.cleared && !o.paidAt)).toBe(true);
  });
});

describe('bulutta gelirler', () => {
  const income = payment({ id: 'g1', title: 'Kira', category: 'gelir-kira' });
  const mark = {
    id: 'g1_2026-09-15',
    paymentId: 'g1',
    originalDate: '2026-09-15',
    status: 'paid' as const,
    updatedAt: '2026-09-15T10:00:00.000Z',
  };
  const backup = (over = {}) => ({
    version: 1 as const,
    exportedAt: '',
    payments: [payment()],
    overrides: [],
    contacts: [],
    settings: DEFAULT_SETTINGS,
    ...over,
  });
  let phone: InstanceType<typeof FirestoreRepository>;
  let computer: InstanceType<typeof FirestoreRepository>;
  beforeEach(async () => {
    fake.docs.clear();
    fake.commits = 0;
    fake.failCommit = 0;
    phone = new FirestoreRepository();
    computer = new FirestoreRepository();
    await phone.saveIncome(income);
    await phone.saveOverride(mark);
  });

  it('öbür cihazda görünür, ödeme listesine karışmaz; silinince işareti de gider', async () => {
    expect(await computer.listIncomes()).toHaveLength(1);
    expect(await computer.listPayments()).toHaveLength(0);
    await computer.purgeIncome('g1');
    expect(await phone.getIncome('g1')).toBeUndefined();
    expect(await phone.listOverrides()).toHaveLength(0);
  });

  it('eski yedek gelirlere dokunmaz, yeni yedek yerine koyar', async () => {
    await phone.importAll(backup(), 'replace');
    expect(await computer.listIncomes()).toHaveLength(1);
    expect(await computer.listOverrides()).toHaveLength(1);
    await phone.importAll(backup({ incomes: [{ ...income, id: 'g2' }] }), 'replace');
    expect((await computer.listIncomes()).map((i) => i.id)).toEqual(['g2']);
    expect(await computer.listOverrides()).toHaveLength(0);
  });

  it('süresi dolan çöp temizlenir', async () => {
    await phone.saveIncome({ ...income, deletedAt: '2026-01-01T00:00:00.000Z' });
    expect(await computer.purgeExpiredTrash()).toBe(1);
    expect(await phone.listIncomes()).toHaveLength(0);
  });
});
