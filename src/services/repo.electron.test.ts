/** Windows deposu: geri alma ve yedek yüklerken cihaz ayarlarının korunması. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dayPlan, makeOverride } from '../domain/schedule';
import { categoryOccurrences, summarizePeriod, totalsByCurrency } from '../domain/stats';
import { DEFAULT_SETTINGS, type Occurrence, type Payment } from '../domain/types';
import {
  applyUndo,
  findOverride,
  lastUndoFor,
  MAX_UNDO,
  paymentStamp,
  pushUndo,
  type UndoEntry,
} from '../domain/undo';
import { ElectronRepository } from './repo.electron';

const DAY = '2026-12-26';
const payment = (over: Partial<Payment> = {}): Payment => ({
  id: 'p1',
  no: 1,
  title: 'Kira',
  amount: 100,
  currency: 'TRY',
  category: 'kira',
  recurrence: { type: 'once', date: DAY },
  monthEndPolicy: 'clampToLastDay',
  weekendPolicy: 'none',
  remindDaysBefore: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});
const occurrence = (p: Payment, override?: Occurrence['override']): Occurrence => ({
  paymentId: p.id,
  payment: p,
  originalDate: DAY,
  date: DAY,
  status: override?.status ?? 'pending',
  overdue: false,
  override,
});

let repo: ElectronRepository;
beforeEach(() => {
  vi.stubGlobal('window', { timeless: { db: { read: async () => ({}), write: async () => true } } });
  repo = new ElectronRepository();
});

/** store.ts içindeki sırayla: önceki hâlin kopyası, işlem, sonraki damga. */
async function change(gone: boolean, run: () => Promise<void>): Promise<UndoEntry> {
  const before = structuredClone(await repo.getPayment('p1'))!;
  await run();
  const after = paymentStamp((await repo.getPayment('p1'))!);
  return { kind: 'payment', label: '', paymentId: 'p1', before, after, gone };
}

describe('geri al', () => {
  it('silinen, arşivlenen ve düzenlenen kayıt eski hâline döner', async () => {
    await repo.savePayment(payment());
    const steps = [
      () => repo.trashPayment('p1'),
      () => repo.savePayment(payment({ archivedAt: 'x', updatedAt: 'y' })),
      () => repo.savePayment(payment({ title: 'Yanlış', amount: 5, updatedAt: 'z' })),
    ];
    for (const step of steps) {
      const entry = await change(true, step);
      expect(await repo.getPayment('p1')).not.toEqual(payment());
      expect(await applyUndo(repo, entry)).toBe(true);
      expect(await repo.getPayment('p1')).toEqual(payment());
    }
  });

  it('arka arkaya iki işlem sondan başa geri alınır', async () => {
    await repo.savePayment(payment());
    const first = await change(false, () =>
      repo.savePayment(payment({ title: 'A', updatedAt: 'a' })),
    );
    const second = await change(true, () => repo.trashPayment('p1'));
    expect(await applyUndo(repo, second)).toBe(true);
    expect(await applyUndo(repo, first)).toBe(true);
    expect((await repo.getPayment('p1'))!.title).toBe('Kira');
  });

  it('ödendi ve erteleme geri alınır', async () => {
    const p = payment();
    const base = { kind: 'override' as const, label: '', paymentId: 'p1', originalDate: DAY };
    const find = () => findOverride(repo, 'p1', DAY);
    await repo.saveOverride(
      makeOverride(occurrence(p), { status: 'deferred', deferredTo: '2026-12-30' }, new Date(1)),
    );
    const deferred = structuredClone(await find());
    await repo.saveOverride(makeOverride(occurrence(p, deferred), { status: 'paid' }, new Date(2)));
    const paid = (await find())!.updatedAt;
    expect(await applyUndo(repo, { ...base, before: deferred, after: paid })).toBe(true);
    expect(await find()).toEqual(deferred);
    const entry = { ...base, before: undefined, after: deferred!.updatedAt };
    expect(await applyUndo(repo, entry)).toBe(true);
    expect(await find()).toBeUndefined();
  });

  it('kayıt sonradan değiştiyse ya da kalıcı silindiyse dokunmaz', async () => {
    await repo.savePayment(payment());
    const entry = await change(false, () => repo.savePayment(payment({ updatedAt: 'benim' })));
    await repo.savePayment(payment({ title: 'Öbür cihaz', updatedAt: 'öbür' }));
    expect(await applyUndo(repo, entry)).toBe(false);
    expect((await repo.getPayment('p1'))!.title).toBe('Öbür cihaz');
    await repo.purgePayment('p1');
    expect(await applyUndo(repo, entry)).toBe(false);
  });

  it('liste sınırlıdır; satır kendi son işlemini bulur', () => {
    const entry = (paymentId: string, originalDate: string): UndoEntry => ({
      kind: 'override',
      label: '',
      paymentId,
      originalDate,
      before: undefined,
      after: 'x',
    });
    let stack: UndoEntry[] = [];
    for (let i = 0; i < MAX_UNDO + 5; i++) stack = pushUndo(stack, entry(`p${i}`, DAY));
    expect(stack).toHaveLength(MAX_UNDO);
    expect(lastUndoFor(stack, 'p24', DAY)).toBe(stack.at(-1));
    expect(lastUndoFor(stack, 'p24', '2026-12-27')).toBeUndefined();
    expect(lastUndoFor(stack, 'p0', DAY)).toBeUndefined();
  });
});

it('yedek yüklenince cihazın PIN ve plan saati kalır, yedektekiler alınmaz', async () => {
  const mine = { ...DEFAULT_SETTINGS, pinHash: 'benim', planPopupEnabled: true, planPopupAt: '08:15' };
  const backup = (pinHash?: string) => ({
    version: 1 as const,
    exportedAt: '',
    payments: [],
    overrides: [],
    contacts: [],
    settings: { ...DEFAULT_SETTINGS, documentOwner: 'YEDEK', pinHash },
  });
  await repo.saveSettings(mine);
  await repo.importAll(backup(), 'replace');
  expect(await repo.getSettings()).toEqual({ ...mine, documentOwner: 'YEDEK' });
  await repo.saveSettings(DEFAULT_SETTINGS);
  await repo.importAll(backup('başkası'), 'merge');
  expect((await repo.getSettings()).pinHash).toBeUndefined();
});

it('kategori listesinin toplamı gider çubuğuyla aynıdır, silinmiş kategori Diğer’dedir', () => {
  const list = [
    payment(),
    payment({ id: 'p2', amount: 40, category: 'kart' }),
    payment({ id: 'p3', amount: 7, category: 'silinmis-ozel' }),
    payment({ id: 'p4', amount: 9, currency: 'USD' }),
    payment({ id: 'p5', amount: 60, recurrence: { type: 'once', date: '2026-12-02' } }),
  ];
  const opts = { today: DAY, currency: 'TRY' as const, categories: DEFAULT_SETTINGS };
  const stats = summarizePeriod(list, [], 'month', DAY, opts);
  expect(stats.byCategory.length).toBeGreaterThan(1);
  for (const row of stats.byCategory) {
    const items = categoryOccurrences(list, [], row.id, stats.from, stats.to, opts);
    expect(items).toHaveLength(row.count);
    expect(totalsByCurrency(items)[0].total).toBe(row.total);
  }
  expect(categoryOccurrences(list, [], 'kira', DAY, DAY, opts).map((o) => o.paymentId)).toEqual(['p1']);
});

describe('geçmiş temizliği', () => {
  it('ödenmiş eski kaydı gecikmeli olarak geri getirmez, ödenmemişe dokunmaz', async () => {
    const paid = payment({ id: 'eski', recurrence: { type: 'once', date: '2026-03-01' } });
    const unpaid = payment({ id: 'borc', recurrence: { type: 'once', date: '2026-03-02' } });
    const o = { ...occurrence(paid), originalDate: '2026-03-01' };
    await repo.saveOverride(makeOverride(o, { status: 'paid', note: 'x' }, new Date(2026, 2, 1)));
    const plan = async () => dayPlan([paid, unpaid], await repo.listOverrides(), DAY, DAY);

    expect(await repo.purgeOverridesBefore('2026-06-26')).toBe(1);
    expect((await plan()).overdue.map((x) => x.paymentId)).toEqual(['borc']);
    const [left] = await repo.listOverrides();
    expect([left.cleared, left.note, left.paidAt]).toEqual([true, undefined, undefined]);
    // Eski gün listelerinde de görünmez; ikinci temizlikte yeniden sayılmaz
    expect(dayPlan([paid], [left], '2026-03-01', DAY).items).toHaveLength(0);
    expect(await repo.purgeOverridesBefore('2026-06-26')).toBe(0);
  });
});

describe('gelirler', () => {
  const income = (over: Partial<Payment> = {}) =>
    payment({ id: 'g1', title: 'Dükkân kirası', category: 'gelir-kira', no: undefined, ...over });
  const received = () => makeOverride(occurrence(income()), { status: 'paid' });

  it('ödemelerden ayrı durur, yedeğe girer', async () => {
    await repo.saveIncome(income());
    await repo.saveIncome(income({ amount: 250 }));
    expect(await repo.listPayments()).toHaveLength(0);
    expect((await repo.exportAll()).incomes).toEqual([income({ amount: 250 })]);
  });

  it('silinen gelir geri alınır; işareti de geri alınabilir', async () => {
    await repo.saveIncome(income());
    const gone = income({ deletedAt: '2026-12-26T10:00:00.000Z' });
    await repo.saveIncome(gone);
    const entry: UndoEntry = {
      kind: 'payment',
      label: '',
      paymentId: 'g1',
      income: true,
      before: income(),
      after: paymentStamp(gone),
      gone: true,
    };
    expect(await applyUndo(repo, entry)).toBe(true);
    expect((await repo.getIncome('g1'))?.deletedAt).toBeUndefined();
    expect(await repo.listPayments()).toHaveLength(0);
  });

  it('kalıcı silme ve süresi dolan çöp, işaretleri de götürür', async () => {
    for (const purge of [() => repo.purgeIncome('g1'), () => repo.purgeExpiredTrash()]) {
      await repo.saveIncome(income({ deletedAt: '2026-01-01T00:00:00.000Z' }));
      await repo.saveOverride(received());
      await purge();
      expect(await repo.listIncomes()).toHaveLength(0);
      expect(await repo.listOverrides()).toHaveLength(0);
    }
  });

  it('gelir bilmeyen eski yedek gelirleri, işaretlerini ve kategorilerini silmez', async () => {
    const custom = { id: 'gelir-ozel-faiz-1', label: 'Faiz' };
    await repo.saveSettings({ ...DEFAULT_SETTINGS, customCategories: [custom] });
    await repo.savePayment(payment({ id: 'eski' }));
    await repo.saveIncome(income());
    await repo.saveOverride(received());
    const old = {
      version: 1 as const,
      exportedAt: '',
      payments: [payment()],
      overrides: [],
      contacts: [],
      settings: DEFAULT_SETTINGS,
    };
    await repo.importAll(old, 'replace');
    expect((await repo.listPayments()).map((p) => p.id)).toEqual(['p1']);
    expect(await repo.listIncomes()).toHaveLength(1);
    expect((await repo.listOverrides()).map((o) => o.paymentId)).toEqual(['g1']);
    expect((await repo.getSettings()).customCategories).toEqual([custom]);

    await repo.importAll(
      { ...old, settings: { ...DEFAULT_SETTINGS, customCategories: [custom] } },
      'replace',
    );
    expect((await repo.getSettings()).customCategories).toEqual([custom]);

    // Yeni yedekte liste boşsa gerçekten boştur
    await repo.importAll({ ...old, incomes: [] }, 'replace');
    expect(await repo.listIncomes()).toHaveLength(0);
    expect(await repo.listOverrides()).toHaveLength(0);
  });
});
