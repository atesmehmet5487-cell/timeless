/**
 * Bulut deposu (Firestore).
 *
 * Dexie ve Electron sürümleriyle aynı `Repository` arayüzünü uygular, bu
 * yüzden ekranlar hangi depoyla çalıştığını bilmez.
 *
 * Çevrimdışı: Firestore'un kalıcı önbelleği sayesinde okuma/yazma internet
 * olmadan da sürer; yazmalar bağlantı gelince kendiliğinden gönderilir.
 *
 * Silme: satırlar hemen yok edilmez, `deletedAt` damgası konur. Aksi hâlde
 * bir cihazda silinen kayıt, diğer cihaz eski hâlini yazdığında geri gelir.
 *
 * Kayıt, müdahale ve kişi **bütün olarak** yazılır (merge yok). merge ile
 * yazınca boşaltılan alan gönderilmediği için bulutta eski değeriyle kalıyordu:
 * silinen not/IBAN geri geliyor, arşivden çıkarılan kayıt görünmüyor, işareti
 * kaldırılıp yeniden "ödendi" yapılan kalem silinmiş sayılıyordu.
 */
import { clearedOverride, isOldPaid } from '../domain/schedule';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import * as D from '../domain/date';
import type { NumberChange } from '../domain/numbering';
import { DEFAULT_SETTINGS } from '../domain/types';
import type { Contact, ISODate, Override, Payment, Settings } from '../domain/types';
import { cloudDb, currentTeamId } from './cloud';
import {
  importedSettings,
  replacedRecords,
  TRASH_RETENTION_DAYS,
  type BackupData,
  type Repository,
} from './repo';
import { VaultExistsError, type VaultEntry, type VaultMeta, type VaultStore } from './vault';

type Collection = 'payments' | 'incomes' | 'overrides' | 'contacts' | 'vault';

function teamPath(name: Collection | 'settings'): string {
  return `teams/${currentTeamId()}/${name}`;
}

/** Firestore `undefined` kabul etmez; boş alanlar temizlenir. */
function clean(value: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = item;
  }
  return out;
}

/**
 * Kasa bilgisi, kayıtlarla aynı koleksiyonda `_meta` belgesindedir. Tek belge
 * okuması (getDoc) çevrimdışıyken önbellekte yoksa hata verir ve açılışı
 * durdururdu; koleksiyon okuması vermez.
 */
const vaultMetaRef = () => doc(cloudDb(), teamPath('vault'), '_meta');

export class FirestoreRepository implements Repository {
  readonly vault: VaultStore = {
    read: async () => {
      const all = await this.readAll<VaultMeta | VaultEntry>('vault');
      return {
        meta: all.find((item): item is VaultMeta => 'salt' in item) ?? null,
        entries: all.filter((item): item is VaultEntry => !('salt' in item)),
      };
    },
    // İşlem (transaction) sunucuya sorar: çevrimdışı bir cihaz, öbürünün
    // kurduğu kasanın anahtarının üzerine yazamaz.
    saveMeta: (meta) =>
      runTransaction(cloudDb(), async (tx) => {
        const current = await tx.get(vaultMetaRef());
        if (current.exists() && (current.data() as VaultMeta).id !== meta.id) {
          throw new VaultExistsError();
        }
        tx.set(vaultMetaRef(), clean(meta));
      }),
    saveEntry: async (entry) => {
      await setDoc(doc(cloudDb(), teamPath('vault'), entry.id), clean(entry));
    },
    clear: async () => {
      const refs = (await this.vault.read()).entries.map((entry) =>
        doc(cloudDb(), teamPath('vault'), entry.id),
      );
      // Kasa bilgisi en son silinir: yarıda kalırsa işlem yeniden denenebilsin
      refs.push(vaultMetaRef());
      for (let i = 0; i < refs.length; i += 450) {
        const batch = writeBatch(cloudDb());
        for (const ref of refs.slice(i, i + 450)) batch.delete(ref);
        await batch.commit();
      }
    },
  };

  async init(): Promise<void> {
    // Firestore bağlantısı ilk erişimde kurulur; ayrı hazırlık gerekmiyor.
    cloudDb();
  }

  private async readAll<T>(name: Collection): Promise<T[]> {
    const snapshot = await getDocs(collection(cloudDb(), teamPath(name)));
    return snapshot.docs.map((item) => item.data() as T);
  }

  async listPayments(opts?: {
    includeDeleted?: boolean;
    includeArchived?: boolean;
  }): Promise<Payment[]> {
    const all = await this.readAll<Payment>('payments');
    return all.filter(
      (p) => (opts?.includeDeleted || !p.deletedAt) && (opts?.includeArchived || !p.archivedAt),
    );
  }

  async getPayment(id: string): Promise<Payment | undefined> {
    const snapshot = await getDoc(doc(cloudDb(), teamPath('payments'), id));
    return snapshot.exists() ? (snapshot.data() as Payment) : undefined;
  }

  async savePayment(payment: Payment): Promise<void> {
    await setDoc(doc(cloudDb(), teamPath('payments'), payment.id), clean(payment));
  }

  async setNumbers(changes: NumberChange[]): Promise<void> {
    for (let i = 0; i < changes.length; i += 450) {
      const batch = writeBatch(cloudDb());
      // update: kayıt bu arada kalıcı silindiyse yarım belge olarak dirilmesin
      for (const { id, no } of changes.slice(i, i + 450)) {
        batch.update(doc(cloudDb(), teamPath('payments'), id), { no });
      }
      await batch.commit();
    }
  }

  async trashPayment(id: string): Promise<void> {
    await setDoc(
      doc(cloudDb(), teamPath('payments'), id),
      { deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      { merge: true },
    );
  }

  async restorePayment(id: string): Promise<void> {
    await setDoc(
      doc(cloudDb(), teamPath('payments'), id),
      { deletedAt: deleteField(), updatedAt: new Date().toISOString() },
      { merge: true },
    );
  }

  purgePayment(id: string): Promise<void> {
    return this.purgeRecord('payments', id);
  }

  /** Kaydı ve müdahalelerini kalıcı siler. */
  private async purgeRecord(name: 'payments' | 'incomes', id: string): Promise<void> {
    const batch = writeBatch(cloudDb());
    batch.delete(doc(cloudDb(), teamPath(name), id));
    const overrides = await this.readAll<Override>('overrides');
    for (const override of overrides.filter((o) => o.paymentId === id)) {
      batch.delete(doc(cloudDb(), teamPath('overrides'), override.id));
    }
    await batch.commit();
  }

  async purgeExpiredTrash(olderThanDays = TRASH_RETENTION_DAYS): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 86400000).toISOString();
    let removed = 0;
    for (const name of ['payments', 'incomes'] as const) {
      for (const { id, deletedAt } of await this.readAll<Payment>(name)) {
        if (!deletedAt || deletedAt >= cutoff) continue;
        await this.purgeRecord(name, id);
        removed++;
      }
    }
    return removed;
  }

  listIncomes(): Promise<Payment[]> {
    return this.readAll<Payment>('incomes');
  }

  async getIncome(id: string): Promise<Payment | undefined> {
    const snapshot = await getDoc(doc(cloudDb(), teamPath('incomes'), id));
    return snapshot.exists() ? (snapshot.data() as Payment) : undefined;
  }

  async saveIncome(income: Payment): Promise<void> {
    await setDoc(doc(cloudDb(), teamPath('incomes'), income.id), clean(income));
  }

  purgeIncome(id: string): Promise<void> {
    return this.purgeRecord('incomes', id);
  }

  async listOverrides(from?: ISODate, to?: ISODate): Promise<Override[]> {
    const all = (await this.readAll<Override & { deletedAt?: string }>('overrides')).filter(
      (o) => !o.deletedAt,
    );
    if (!from && !to) return all;
    return all.filter((o) => {
      const dates = [o.originalDate, o.deferredTo].filter(Boolean) as ISODate[];
      return dates.some((d) => (!from || d >= from) && (!to || d <= to));
    });
  }

  async saveOverride(override: Override): Promise<void> {
    // Anahtar seri + gün olduğundan belge kimliği de ondan üretilir:
    // aynı günün müdahalesi iki kez oluşmaz, cihazlar aynı satıra yazar.
    // Bütün olarak yazılır: önceki silinme damgası ve erteleme tarihi kalmaz.
    const id = `${override.paymentId}_${override.originalDate}`;
    await setDoc(doc(cloudDb(), teamPath('overrides'), id), clean({ ...override, id }));
  }

  async deleteOverride(id: string): Promise<void> {
    const all = await this.readAll<Override>('overrides');
    const target = all.find((o) => o.id === id);
    if (!target) return;
    const docId = `${target.paymentId}_${target.originalDate}`;
    await setDoc(
      doc(cloudDb(), teamPath('overrides'), docId),
      { deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      { merge: true },
    );
  }

  async purgeOverridesBefore(date: ISODate): Promise<number> {
    // Kaldırılmış işaretler hariç: onların günü yeniden ödenmemiş durumda
    const stale = (await this.listOverrides()).filter((o) => isOldPaid(o, date));
    await this.commitAll(
      stale.map((o) => {
        const id = `${o.paymentId}_${o.originalDate}`;
        return { name: 'overrides' as const, id, value: clean({ ...clearedOverride(o), id }) };
      }),
    );
    return stale.length;
  }

  async listContacts(): Promise<Contact[]> {
    const all = (await this.readAll<Contact & { deletedAt?: string }>('contacts')).filter(
      (c) => !c.deletedAt,
    );
    return all.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  async saveContact(contact: Contact): Promise<void> {
    await setDoc(doc(cloudDb(), teamPath('contacts'), contact.id), clean(contact));
  }

  async deleteContact(id: string): Promise<void> {
    await setDoc(
      doc(cloudDb(), teamPath('contacts'), id),
      { deletedAt: new Date().toISOString() },
      { merge: true },
    );
  }

  /**
   * Ayarların yalnızca ekibe ait olanları bulutta tutulur.
   * Tema, bildirim saatleri ve PIN cihaza özeldir; onlar yerel kalır.
   */
  async getSettings(): Promise<Settings> {
    const snapshot = await getDoc(doc(cloudDb(), teamPath('settings'), 'team'));
    const shared = snapshot.exists() ? (snapshot.data() as Partial<Settings>) : {};
    return { ...DEFAULT_SETTINGS, ...shared };
  }

  async saveSettings(settings: Settings): Promise<void> {
    const shared: Partial<Settings> = {
      documentOwner: settings.documentOwner,
      customCategories: settings.customCategories,
      categoryNames: settings.categoryNames,
      hiddenCategories: settings.hiddenCategories,
      defaultCurrency: settings.defaultCurrency,
      defaultWeekendPolicy: settings.defaultWeekendPolicy,
      defaultMonthEndPolicy: settings.defaultMonthEndPolicy,
    };
    await setDoc(doc(cloudDb(), teamPath('settings'), 'team'), clean(shared), { merge: true });
  }

  /**
   * Başka bir cihaz veriyi değiştirince haber verir: uygulama açıkken
   * telefonda eklenen kayıt bilgisayarda yeniden başlatmadan görünsün.
   *
   * Bu cihazın kendi yazmaları (hasPendingWrites) sayılmaz — onlardan sonra
   * ekran zaten tazeleniyor. Art arda gelen olaylar tek tazelemede toplanır.
   */
  watch(onChange: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (snapshot: { metadata: { hasPendingWrites: boolean } }) => {
      if (snapshot.metadata.hasPendingWrites) return;
      clearTimeout(timer);
      timer = setTimeout(onChange, 400);
    };
    const db = cloudDb();
    const stops = [
      onSnapshot(collection(db, teamPath('payments')), changed),
      onSnapshot(collection(db, teamPath('incomes')), changed),
      onSnapshot(collection(db, teamPath('overrides')), changed),
      onSnapshot(collection(db, teamPath('contacts')), changed),
      onSnapshot(doc(db, teamPath('settings'), 'team'), changed),
      onSnapshot(collection(db, teamPath('vault')), changed),
    ];
    return () => {
      clearTimeout(timer);
      stops.forEach((stop) => stop());
    };
  }

  async exportAll(): Promise<BackupData> {
    const [payments, incomes, overrides, contacts, settings] = await Promise.all([
      this.listPayments({ includeArchived: true, includeDeleted: true }),
      this.listIncomes(),
      this.listOverrides(),
      this.listContacts(),
      this.getSettings(),
    ]);
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      payments,
      incomes,
      overrides,
      contacts,
      settings,
    };
  }

  /**
   * Önce yedeğin tamamı yazılır, 'replace' ise yedekte olmayanlar ancak ondan
   * sonra silinir: yükleme yarıda kalırsa eldeki kayıtlar kaybolmaz. Her parça
   * beklenir; biri yazılamazsa "yüklendi" denmez. Yeniden denemek zararsızdır.
   */
  async importAll(data: BackupData, mode: 'replace' | 'merge'): Promise<void> {
    const overrideId = (o: Override) => `${o.paymentId}_${o.originalDate}`;
    try {
      const { incomes, overrides: marks } =
        mode === 'replace' && !data.incomes
          ? replacedRecords(data, {
              incomes: await this.listIncomes(),
              overrides: await this.readAll<Override>('overrides'),
            })
          : { incomes: data.incomes ?? [], overrides: data.overrides };
      await this.commitAll([
        ...incomes.map((i) => ({ name: 'incomes' as const, id: i.id, value: clean(i) })),
        ...data.payments.map((p) => ({ name: 'payments' as const, id: p.id, value: clean(p) })),
        ...marks.map((o) => ({
          name: 'overrides' as const,
          id: overrideId(o),
          value: clean({ ...o, id: overrideId(o) }),
        })),
        ...data.contacts.map((c) => ({ name: 'contacts' as const, id: c.id, value: clean(c) })),
      ]);
      await this.saveSettings(importedSettings(data, await this.getSettings()));

      if (mode === 'replace') {
        const [payments, oldIncomes, overrides] = await Promise.all([
          this.readAll<Payment>('payments'),
          this.listIncomes(),
          this.readAll<Override>('overrides'),
        ]);
        const keptPayments = new Set(data.payments.map((p) => p.id));
        const keptIncomes = new Set(incomes.map((i) => i.id));
        const keptOverrides = new Set(marks.map(overrideId));
        await this.commitAll([
          ...payments
            .filter((p) => !keptPayments.has(p.id))
            .map((p) => ({ name: 'payments' as const, id: p.id })),
          ...oldIncomes
            .filter((i) => !keptIncomes.has(i.id))
            .map((i) => ({ name: 'incomes' as const, id: i.id })),
          ...overrides
            .filter((o) => !keptOverrides.has(overrideId(o)))
            .map((o) => ({ name: 'overrides' as const, id: overrideId(o) })),
        ]);
      }
    } catch (error) {
      throw new Error(
        'Buluta yükleme tamamlanamadı. İnternet bağlantını kontrol edip yeniden dene.',
        { cause: error },
      );
    }
  }

  /** Firestore'un 500 işlem sınırı için parçalara böler; value yoksa siler. */
  private async commitAll(
    items: { name: Collection; id: string; value?: Record<string, unknown> }[],
  ): Promise<void> {
    const db = cloudDb();
    for (let i = 0; i < items.length; i += 450) {
      const batch = writeBatch(db);
      for (const { name, id, value } of items.slice(i, i + 450)) {
        const ref = doc(db, teamPath(name), id);
        if (value) batch.set(ref, value);
        else batch.delete(ref);
      }
      await batch.commit();
    }
  }
}

/** Yedek dosyası adı — bulut modunda da aynı biçim. */
export function backupFileName(now: Date = new Date()): string {
  return `timeless-yedek-${D.today(now)}.json`;
}
