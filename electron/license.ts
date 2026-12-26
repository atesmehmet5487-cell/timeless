/**
 * Lisans denetimi (yalnızca Windows sürümü).
 *
 * Anahtar "TL1-<bilgisayar kodu>-<veriliş>-<bitiş>-<imza>" biçimindedir. İmzayı
 * üreten özel anahtar depoda ve programda bulunmaz; burada yalnızca doğrulama
 * yapan açık anahtar var. Bitiş 00000000 ise lisans süresizdir.
 *
 * İnternet gerekmez. Saati geri almak işe yaramasın diye görülen en ileri
 * zaman (lastSeen) saklanır ve süre ona göre hesaplanır.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const TRIAL_DAYS = 15;
const DAY = 86_400_000;
/** Karışan harfler (I, L, O, U) yok; son karakter sağlama hanesi. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export interface PublicKeyXY {
  x: string;
  y: string;
}

const PUBLIC_KEY: PublicKeyXY = {
  x: 'jpiWtb-CPwofalEyujNYV5xT-hz11C-2cHDn2oqy7D0',
  y: 'mlBZ_PEVhjjGJ378lEYiLsFwvjX1-O-BxU56cdiuWb8',
};

interface LicenseState {
  trialStart: number;
  lastSeen: number;
  key?: string;
}

export interface LicenseStatus {
  state: 'trial' | 'licensed' | 'expired';
  /** Kullanıcının ileteceği bilgisayar kodu: "ABCD-1234-EFGH". */
  machine: string;
  /** Lisansın son günü (YYYY-AA-GG); süresizse ya da lisans yoksa null. */
  expires: string | null;
  /** Bugün dahil kalan gün; süresizse null. */
  daysLeft: number | null;
  /** Daha önce geçerli bir lisans girilmiş mi? */
  hadLicense: boolean;
}

export type ActivateResult = { ok: true; status: LicenseStatus } | { ok: false; message: string };

export function machineCode(seed: string): string {
  const hash = createHash('sha256').update(`timeless|${seed.trim().toLowerCase()}`).digest();
  let code = '';
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const value = hash[i] % 32;
    code += LETTERS[value];
    sum += (2 * i + 1) * value;
  }
  return code + LETTERS[sum % 32];
}

function localDay(time: number): string {
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

const iso = (day: string) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
const dayNumber = (day: string) => Date.parse(`${iso(day)}T00:00:00Z`) / DAY;

interface ParsedKey {
  machine: string;
  issued: string;
  /** null = süresiz */
  expires: string | null;
}

/** İmzası geçerliyse anahtarın içeriğini, değilse null döndürür. */
export function parseKey(raw: string, publicKey: PublicKeyXY = PUBLIC_KEY): ParsedKey | null {
  // Mesajlaşma uygulamaları araya boşluk/satır sonu koyabiliyor
  const key = raw.replace(/\s+/g, '').toUpperCase();
  const match = /^(TL1-([0-9A-Z]{12})-(\d{8})-(\d{8}))-([0-9A-F]{128})$/.exec(key);
  if (!match) return null;
  const [, body, machine, issued, expires, signature] = match;
  const valid = verify(
    'sha256',
    Buffer.from(body, 'ascii'),
    {
      key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', ...publicKey }, format: 'jwk' }),
      dsaEncoding: 'ieee-p1363',
    },
    Buffer.from(signature, 'hex'),
  );
  if (!valid) return null;
  return { machine, issued, expires: expires === '00000000' ? null : expires };
}

export class License {
  private readonly machine: string;
  private readonly files: string[];
  private readonly now: () => number;
  private readonly publicKey: PublicKeyXY;

  /** Durum birden çok dosyada tutulur; biri silinince deneme baştan başlamaz. */
  constructor(options: {
    machine: string;
    files: string[];
    now?: () => number;
    publicKey?: PublicKeyXY;
  }) {
    this.machine = options.machine;
    this.files = options.files;
    this.now = options.now ?? Date.now;
    this.publicKey = options.publicKey ?? PUBLIC_KEY;
  }

  private load(): LicenseState {
    const now = this.now();
    const found: LicenseState[] = [];
    for (const file of this.files) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<LicenseState>;
        if (Number.isFinite(data.trialStart) && Number.isFinite(data.lastSeen)) {
          found.push(data as LicenseState);
        }
      } catch {
        /* dosya yok ya da bozuk; öbürüne bakılır */
      }
    }
    return {
      trialStart: Math.min(now, ...found.map((s) => s.trialStart)),
      lastSeen: Math.max(now, ...found.map((s) => s.lastSeen)),
      key: found.find((s) => typeof s.key === 'string')?.key,
    };
  }

  private save(state: LicenseState): void {
    for (const file of this.files) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(state), 'utf8');
      } catch {
        /* biri yazılamazsa öbürü yeter */
      }
    }
  }

  private evaluate(state: LicenseState): LicenseStatus {
    const machine = this.machine.replace(/(.{4})(?=.)/g, '$1-');
    const today = dayNumber(localDay(state.lastSeen));
    const parsed = state.key ? parseKey(state.key, this.publicKey) : null;
    const license = parsed?.machine === this.machine ? parsed : null;

    if (license && !license.expires) {
      return { state: 'licensed', machine, expires: null, daysLeft: null, hadLicense: true };
    }
    if (license?.expires) {
      const daysLeft = Math.max(0, dayNumber(license.expires) - today + 1);
      return {
        state: daysLeft > 0 ? 'licensed' : 'expired',
        machine,
        expires: iso(license.expires),
        daysLeft,
        hadLicense: true,
      };
    }
    const used = today - dayNumber(localDay(state.trialStart));
    const daysLeft = Math.max(0, TRIAL_DAYS - used);
    return {
      state: daysLeft > 0 ? 'trial' : 'expired',
      machine,
      expires: null,
      daysLeft,
      hadLicense: false,
    };
  }

  status(): LicenseStatus {
    const state = this.load();
    this.save(state);
    return this.evaluate(state);
  }

  activate(raw: string): ActivateResult {
    const parsed = parseKey(raw, this.publicKey);
    if (!parsed) {
      return { ok: false, message: 'Anahtar geçersiz. Tamamını kopyaladığından emin ol.' };
    }
    if (parsed.machine !== this.machine) {
      return { ok: false, message: 'Bu anahtar başka bir bilgisayar için verilmiş.' };
    }
    const state = this.load();
    const key = raw.replace(/\s+/g, '').toUpperCase();
    const now = this.now();
    if (dayNumber(localDay(now)) < dayNumber(parsed.issued) - 1) {
      return { ok: false, message: 'Bilgisayarın tarihi yanlış görünüyor. Düzeltip yeniden dene.' };
    }
    // Saat bir ara yanlışlıkla ileri kaldıysa yeni verilen anahtar bunu düzeltir;
    // eldeki eski anahtarı yeniden girmek düzeltmez.
    const current = state.key ? parseKey(state.key, this.publicKey) : null;
    const newer = !current || dayNumber(parsed.issued) > dayNumber(current.issued);
    const next: LicenseState = { ...state, key, lastSeen: newer ? now : state.lastSeen };
    const status = this.evaluate(next);
    if (status.state !== 'licensed') {
      return { ok: false, message: 'Bu anahtarın süresi dolmuş.' };
    }
    this.save(next);
    return { ok: true, status };
  }
}
