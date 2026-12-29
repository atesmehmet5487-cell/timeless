/**
 * Girişte cihazda kalmış kayıtları buluta taşır.
 *
 * Kural basit: **bulutta olmayan** kayıtlar yukarı çıkar, bulutta olanlara
 * dokunulmaz. Böylece bir cihazdaki eski kopya, ekibin güncel verisinin
 * üzerine hiçbir zaman yazmaz — ama gerçek kayıtlar da o cihazda mahsur
 * kalmaz.
 *
 * Her girişte çalışır: ilk girişte hepsi, sonrakilerde yalnızca aradaki
 * fark taşınır. Silinen kayıtlar bulutta "mezar taşı" olarak durduğu için
 * (deletedAt) geri dirilmezler.
 *
 * Ayarlar yalnızca bulut boşken taşınır; doluysa ekibin ayarları esastır.
 */
import type { BackupData, Repository } from './repo';
import { mergeVault } from './vault';

export interface MigrationResult {
  moved: boolean;
  payments: number;
  incomes: number;
  overrides: number;
  contacts: number;
  reason?: 'yerel-boş';
}

/** Bulutta hangi kimlikler var? */
async function cloudIds(cloud: Repository): Promise<{
  payments: Set<string>;
  incomes: Set<string>;
  overrides: Set<string>;
  contacts: Set<string>;
}> {
  const [payments, incomes, overrides, contacts] = await Promise.all([
    cloud.listPayments({ includeArchived: true, includeDeleted: true }),
    cloud.listIncomes(),
    cloud.listOverrides(),
    cloud.listContacts(),
  ]);
  return {
    payments: new Set(payments.map((p) => p.id)),
    incomes: new Set(incomes.map((i) => i.id)),
    // Müdahaleler (paymentId, tarih) ikilisiyle tekilleşir
    overrides: new Set(overrides.map((o) => `${o.paymentId}_${o.originalDate}`)),
    contacts: new Set(contacts.map((c) => c.id)),
  };
}

export async function migrateLocalToCloud(
  local: Repository,
  cloud: Repository,
): Promise<MigrationResult> {
  const empty = { moved: false, payments: 0, incomes: 0, overrides: 0, contacts: 0 };

  const backup: BackupData = await local.exportAll();
  const localIncomes = backup.incomes ?? [];
  if (backup.payments.length + localIncomes.length + backup.contacts.length === 0) {
    return { ...empty, reason: 'yerel-boş' };
  }

  const existing = await cloudIds(cloud);
  const cloudWasEmpty =
    existing.payments.size + existing.incomes.size + existing.contacts.size === 0;

  const payments = backup.payments.filter((p) => !existing.payments.has(p.id));
  const incomes = localIncomes.filter((i) => !existing.incomes.has(i.id));
  const overrides = backup.overrides.filter(
    (o) => !existing.overrides.has(`${o.paymentId}_${o.originalDate}`),
  );
  const contacts = backup.contacts.filter((c) => !existing.contacts.has(c.id));

  // Bulutta numara dağıtılmışsa cihazın numaraları çakışır; taşınanlar
  // numarasız gider ve listenin sonundan yeni numara alır.
  for (const payment of payments) {
    await cloud.savePayment(cloudWasEmpty ? payment : { ...payment, no: undefined });
  }
  for (const income of incomes) await cloud.saveIncome(income);
  for (const override of overrides) await cloud.saveOverride(override);
  for (const contact of contacts) await cloud.saveContact(contact);

  // Belge başlığı, özel kategoriler gibi ortak ayarlar yalnızca ilk kurulumda
  if (cloudWasEmpty) await cloud.saveSettings(backup.settings);

  return {
    moved: payments.length + incomes.length + overrides.length + contacts.length > 0,
    payments: payments.length,
    incomes: incomes.length,
    overrides: overrides.length,
    contacts: contacts.length,
  };
}

/**
 * Cihazdaki şifre kasasını buluta taşır; başarınca cihazdaki kopyayı siler
 * (yoksa bulutta sıfırlanan kasa bir sonraki açılışta geri gelirdi).
 *
 * Bulutta başka şifreli ayrı bir kasa varsa ikisine de dokunulmaz ve true
 * döner; ekranda bunun açıklaması gösterilir.
 */
export async function migrateVaultToCloud(local: Repository, cloud: Repository): Promise<boolean> {
  const result = await mergeVault(await local.vault.read(), cloud.vault);
  if (result === 'birleşti') await local.vault.clear();
  return result === 'farklı-kasa';
}
