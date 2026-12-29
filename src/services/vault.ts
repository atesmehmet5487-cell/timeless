/**
 * Şifre kasası.
 *
 * Uygulama PIN'inden bağımsız bir kasa şifresi vardır. Kayıtlar AES-256-GCM
 * ile şifrelenir; diske ve buluta yalnızca şifreli metin yazılır. Kasa şifresi
 * hiçbir yerde saklanmaz. Unutulursa içerik ancak mail ile kurtarma önceden
 * açıldıysa geri gelir: o zaman kasa anahtarı ayrıca hesabın bulut alanında
 * durur (bkz. recovery.ts).
 *
 * Kayıtları rastgele bir kasa anahtarı şifreler; kasa şifresi yalnızca o
 * anahtarı sarar. Böylece şifre değişince kayıtları yeniden yazmak gerekmez.
 */

const ITERATIONS = 600_000;

/** Şifrelenmiş veri: base64 başlangıç vektörü + base64 şifreli metin. */
export interface Sealed {
  iv: string;
  data: string;
}

export interface VaultMeta {
  /** Kasanın kimliği — başka kasanın kayıtları karışmasın diye. */
  id: string;
  salt: string;
  iterations: number;
  /** Kasa şifresiyle sarılmış anahtar. */
  key: Sealed;
  updatedAt: string;
  /** Mail ile kurtarma bu bulut hesabı için açık. */
  recoveryUid?: string;
}

/** Depoda duran kayıt; silinince içeriği boşaltılır, damgası kalır. */
export interface VaultEntry extends Sealed {
  id: string;
  updatedAt: string;
  deletedAt?: string;
}

/** Kaydın açılmış hâli — yalnızca bellekte bulunur. */
export interface VaultSecret {
  title: string;
  username: string;
  password: string;
  note: string;
}

export interface VaultData {
  meta: VaultMeta | null;
  entries: VaultEntry[];
}

export interface VaultStore {
  /** Silinmiş (damgalı) kayıtlar da döner. */
  read(): Promise<VaultData>;
  /**
   * Kasa bilgisini yazar. Depoda başka kimlikli bir kasa varsa hata verir:
   * üzerine yazmak o kasanın kayıtlarını açılamaz hâle getirirdi.
   */
  saveMeta(meta: VaultMeta): Promise<void>;
  saveEntry(entry: VaultEntry): Promise<void>;
  /** Kasayı bütün kayıtlarıyla siler. */
  clear(): Promise<void>;
}

export class VaultExistsError extends Error {
  constructor() {
    super('Bu hesapta zaten bir kasa var. Ekranı yenileyip onun şifresini gir.');
  }
}

type Bytes = Uint8Array<ArrayBuffer>;

function toBase64(bytes: Bytes): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

async function encrypt(key: CryptoKey, bytes: Bytes, context: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(context);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, bytes);
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

async function decrypt(key: CryptoKey, sealed: Sealed, context: string): Promise<Bytes> {
  const additionalData = new TextEncoder().encode(context);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData },
    key,
    fromBase64(sealed.data),
  );
  return new Uint8Array(plain);
}

async function passwordKey(password: string, salt: Bytes, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function importVaultKey(raw: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function wrap(id: string, raw: Bytes, password: string): Promise<VaultMeta> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await encrypt(await passwordKey(password, salt, ITERATIONS), raw, id);
  return {
    id,
    salt: toBase64(salt),
    iterations: ITERATIONS,
    key,
    updatedAt: new Date().toISOString(),
  };
}

async function unwrap(meta: VaultMeta, password: string): Promise<Bytes | null> {
  const key = await passwordKey(password, fromBase64(meta.salt), meta.iterations);
  try {
    return await decrypt(key, meta.key, meta.id);
  } catch {
    // GCM doğrulaması tutmadı: şifre yanlış
    return null;
  }
}

export async function createVault(password: string): Promise<{ meta: VaultMeta; key: CryptoKey }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const meta = await wrap(crypto.randomUUID(), raw, password);
  return { meta, key: await importVaultKey(raw) };
}

/** Şifre yanlışsa null döner. */
export async function openVault(meta: VaultMeta, password: string): Promise<CryptoKey | null> {
  const raw = await unwrap(meta, password);
  return raw && importVaultKey(raw);
}

/** Eski şifre yanlışsa null döner. Kayıtlar olduğu gibi kalır. */
export async function changeVaultPassword(
  meta: VaultMeta,
  oldPassword: string,
  newPassword: string,
): Promise<VaultMeta | null> {
  const raw = await unwrap(meta, oldPassword);
  return raw && { ...(await wrap(meta.id, raw, newPassword)), ...recoveryOf(meta) };
}

/** Şifre değişse de kasa anahtarı aynıdır; kurtarma açık kalır. */
function recoveryOf({ recoveryUid }: VaultMeta): Pick<VaultMeta, 'recoveryUid'> {
  return recoveryUid ? { recoveryUid } : {};
}

/** Mail ile kurtarma için saklanacak kasa anahtarı; şifre yanlışsa null. */
export async function exportVaultKey(meta: VaultMeta, password: string): Promise<string | null> {
  const raw = await unwrap(meta, password);
  return raw && toBase64(raw);
}

/** Saklanan anahtarla kasaya yeni şifre verir. Kayıtlar olduğu gibi kalır. */
export async function recoverVault(
  meta: VaultMeta,
  exportedKey: string,
  newPassword: string,
): Promise<{ meta: VaultMeta; key: CryptoKey }> {
  const raw = fromBase64(exportedKey);
  return {
    meta: { ...(await wrap(meta.id, raw, newPassword)), ...recoveryOf(meta) },
    key: await importVaultKey(raw),
  };
}

export async function sealSecret(
  key: CryptoKey,
  secret: VaultSecret,
  id: string = crypto.randomUUID(),
): Promise<VaultEntry> {
  const sealed = await encrypt(key, new TextEncoder().encode(JSON.stringify(secret)), id);
  return { ...sealed, id, updatedAt: new Date().toISOString() };
}

export async function openSecret(key: CryptoKey, entry: VaultEntry): Promise<VaultSecret> {
  return JSON.parse(new TextDecoder().decode(await decrypt(key, entry, entry.id))) as VaultSecret;
}

/** Silinen kaydın yerine kalan damga: öbür cihazdaki kopya geri diriltmesin. */
export function vaultTombstone(id: string): VaultEntry {
  const now = new Date().toISOString();
  return { id, iv: '', data: '', updatedAt: now, deletedAt: now };
}

export type VaultMergeResult = 'boş' | 'birleşti' | 'farklı-kasa';

/**
 * Kaynaktaki kasayı hedefe ekler; aynı kayıttan yeni olanı kalır.
 * Hedefte başka bir kasa varsa hiçbir şeye dokunmaz.
 */
export async function mergeVault(source: VaultData, target: VaultStore): Promise<VaultMergeResult> {
  if (!source.meta) return 'boş';
  const current = await target.read();
  if (current.meta && current.meta.id !== source.meta.id) return 'farklı-kasa';
  if (!current.meta) await target.saveMeta(source.meta);
  const known = new Map(current.entries.map((e) => [e.id, e.updatedAt]));
  for (const entry of source.entries) {
    const existing = known.get(entry.id);
    if (existing === undefined || existing < entry.updatedAt) await target.saveEntry(entry);
  }
  return 'birleşti';
}
