/**
 * Depolama arayüzü.
 *
 * İki implementasyonu var:
 *  - repo.dexie.ts     → Android + tarayıcı (IndexedDB)
 *  - repo.electron.ts  → Windows (IPC ile main process'teki JSON dosyası;
 *                        bildirim zamanlayıcısı uygulama kapalıyken de
 *                        aynı veriyi okumak zorunda olduğu için)
 *
 * UI yalnızca bu arayüzü bilir.
 */
import type { NumberChange } from '../domain/numbering';
import { categoryKind } from '../domain/category';
import type { Contact, ISODate, Override, Payment, Settings } from '../domain/types';
import type { VaultData, VaultStore } from './vault';

/** Çöp kutusundaki kayıtların kalıcı silinmeden önce bekleme süresi. */
export const TRASH_RETENTION_DAYS = 30;

export interface BackupData {
  version: 1;
  exportedAt: string;
  payments: Payment[];
  /** Gelirler. 1.5.0 öncesi yedeklerde yoktur. */
  incomes?: Payment[];
  overrides: Override[];
  contacts: Contact[];
  settings: Settings;
  /** Şifre kasası — yalnızca şifreli metin. Eski yedeklerde yoktur. */
  vault?: VaultData;
}

/**
 * Yedekteki ayarlar yüklenirken bu cihaza özel olanlar yerinde kalır: PIN
 * yedekle silinmesin, başkasının PIN'i de bu cihazı kilitlemesin.
 */
export function keepDeviceSettings(incoming: Settings, current: Settings): Settings {
  return {
    ...incoming,
    pinHash: current.pinHash,
    planPopupEnabled: current.planPopupEnabled,
    planPopupAt: current.planPopupAt,
  };
}

/**
 * Gelir bilmeyen eski bir yedek "yerine koy" ile yüklenirken eldeki gelirler
 * ve onların "alındı" işaretleri yerinde kalır; yedek onları hiç tutmamıştı.
 */
export function replacedRecords(
  data: BackupData,
  current: { incomes: Payment[]; overrides: Override[] },
): { incomes: Payment[]; overrides: Override[] } {
  if (data.incomes) return { incomes: data.incomes, overrides: data.overrides };
  const ids = new Set(current.incomes.map((i) => i.id));
  return {
    incomes: current.incomes,
    overrides: [...data.overrides, ...current.overrides.filter((o) => ids.has(o.paymentId))],
  };
}

/** Aynı sebeple eski yedeğin ayarları gelir kategorilerini silmez. */
export function importedSettings(data: BackupData, current: Settings): Settings {
  const { settings } = data;
  if (data.incomes || !settings) return settings;
  const income = (id: string) => categoryKind(id) === 'income';
  // Yedekte zaten bulunan gelir kategorisi listede iki kez çıkmasın
  const known = new Set((settings.customCategories ?? []).map((c) => c.id));
  return {
    ...settings,
    customCategories: [
      ...(settings.customCategories ?? []),
      ...current.customCategories.filter((c) => income(c.id) && !known.has(c.id)),
    ],
    categoryNames: {
      ...settings.categoryNames,
      ...Object.fromEntries(Object.entries(current.categoryNames).filter(([id]) => income(id))),
    },
    hiddenCategories: [
      ...new Set([
        ...(settings.hiddenCategories ?? []),
        ...current.hiddenCategories.filter(income),
      ]),
    ],
  };
}

export interface Repository {
  /** Depoyu hazırlar (şema/dosya oluşturma). */
  init(): Promise<void>;

  listPayments(opts?: { includeDeleted?: boolean; includeArchived?: boolean }): Promise<Payment[]>;
  getPayment(id: string): Promise<Payment | undefined>;
  savePayment(payment: Payment): Promise<void>;
  /** Yalnızca sıra numaralarını yazar; kaydın geri kalanına dokunmaz. */
  setNumbers(changes: NumberChange[]): Promise<void>;
  /** Çöp kutusuna taşır (geri alınabilir). */
  trashPayment(id: string): Promise<void>;
  restorePayment(id: string): Promise<void>;
  /** Kalıcı siler — kaydın müdahaleleri de gider. */
  purgePayment(id: string): Promise<void>;
  /** Süresi dolmuş çöp kayıtlarını temizler, silinen sayısını döner. */
  purgeExpiredTrash(olderThanDays?: number): Promise<number>;

  /**
   * Gelirler ödemelerle aynı biçimdedir ama ayrı durur: aynı hesabı kullanan
   * eski bir sürüm geliri ödenecek borç gibi göstermesin. Çöptekiler de döner.
   */
  listIncomes(): Promise<Payment[]>;
  getIncome(id: string): Promise<Payment | undefined>;
  saveIncome(income: Payment): Promise<void>;
  /** Kalıcı siler — "alındı" işaretleri de gider. */
  purgeIncome(id: string): Promise<void>;

  listOverrides(from?: ISODate, to?: ISODate): Promise<Override[]>;
  saveOverride(override: Override): Promise<void>;
  deleteOverride(id: string): Promise<void>;
  /** Verilen tarihten eski, ödenmiş müdahaleleri siler (arşiv temizliği). */
  purgeOverridesBefore(date: ISODate): Promise<number>;

  listContacts(): Promise<Contact[]>;
  saveContact(contact: Contact): Promise<void>;
  deleteContact(id: string): Promise<void>;

  readonly vault: VaultStore;

  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;

  /**
   * Veri başka bir yerden (öbür cihaz) değişince onChange çağrılır; abonelikten
   * çıkma işlevini döndürür. Yalnızca bulut deposunda var — cihaz depolarını
   * değiştiren tek şey bu uygulamanın kendisi.
   */
  watch?(onChange: () => void): () => void;

  exportAll(): Promise<BackupData>;
  importAll(data: BackupData, mode: 'replace' | 'merge'): Promise<void>;
}
