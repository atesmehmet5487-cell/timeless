/**
 * Şifre kuralları, güç ölçüsü ve şifre üretici.
 *
 * Kasa şifresi bütün kurallara uymak zorundadır. Kasaya yazılan şifrelerde
 * (e-Devlet, banka) kuralı o kurum koyar; orada yalnızca güç gösterilir.
 */

export const MIN_VAULT_PASSWORD = 10;

export interface PasswordRule {
  label: string;
  ok: boolean;
}

/** Şifrenin içinde geçmesi onu kolay tahmin edilir yapan sözcükler. */
const COMMON = [
  'sifre',
  'parola',
  'password',
  'passw0rd',
  'timeless',
  'admin',
  'qwerty',
  'asdfgh',
  'iloveyou',
  'letmein',
  'welcome',
  'fenerbahce',
  'galatasaray',
  'besiktas',
  'trabzonspor',
  'istanbul',
];

/** Art arda gelen tuş ve karakter dizileri (tersleri de aranır). */
const SEQUENCES = [
  '01234567890',
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
];
const RUN = 4;

/** "ŞİFRE" ile "sifre" aynı sayılsın. */
function plain(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

/** Kolay tahmin edilir mi: bilinen sözcük, 1234 / abcd dizisi, aynı karakter. */
export function isGuessable(password: string): boolean {
  const text = plain(password);
  if (COMMON.some((word) => text.includes(word))) return true;
  if (/(.)\1{3}/u.test(text)) return true;
  // "Ab1!Ab1!Ab1!" gibi kısa bir parçanın tekrarı
  if (/^(.{1,4})\1+$/u.test(text)) return true;
  for (let i = 0; i + RUN <= text.length; i++) {
    const part = text.slice(i, i + RUN);
    const reversed = [...part].reverse().join('');
    if (SEQUENCES.some((s) => s.includes(part) || s.includes(reversed))) return true;
  }
  return false;
}

export function passwordRules(password: string): PasswordRule[] {
  return [
    { label: `En az ${MIN_VAULT_PASSWORD} karakter`, ok: [...password].length >= MIN_VAULT_PASSWORD },
    { label: 'Büyük harf (A, B, C)', ok: /\p{Lu}/u.test(password) },
    { label: 'Küçük harf (a, b, c)', ok: /\p{Ll}/u.test(password) },
    { label: 'Rakam (1, 2, 3)', ok: /\p{Nd}/u.test(password) },
    { label: 'İşaret (! ? . * gibi)', ok: /[^\p{L}\p{M}\p{N}\s]/u.test(password) },
    {
      label: 'Kolay tahmin edilmesin (1234, qwerty, “şifre” olmasın)',
      ok: password !== '' && !isGuessable(password),
    },
  ];
}

export function isStrongPassword(password: string): boolean {
  return passwordRules(password).every((rule) => rule.ok);
}

export type Strength = 'zayıf' | 'orta' | 'güçlü';

export function passwordStrength(password: string): Strength {
  const length = [...password].length;
  if (length < 8 || isGuessable(password)) return 'zayıf';
  if (isStrongPassword(password)) return 'güçlü';
  const kinds = [/\p{Lu}/u, /\p{Ll}/u, /\p{Nd}/u, /[^\p{L}\p{M}\p{N}\s]/u].filter((r) =>
    r.test(password),
  ).length;
  if (length >= 16 && kinds >= 2) return 'güçlü';
  return kinds >= 2 ? 'orta' : 'zayıf';
}

export interface GeneratorOptions {
  length: number;
  letters: boolean;
  digits: boolean;
  symbols: boolean;
}

export const DEFAULT_GENERATOR: GeneratorOptions = {
  length: 16,
  letters: true,
  digits: true,
  symbols: true,
};

/** Karıştırılan karakterler (0/O, 1/l/I) yok: şifre elle yazılırken yanılınmasın. */
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!?.*+-_=@#%&';

/** 0..max-1 arası; artan değerler atılır ki her sonuç eşit olasılıkta olsun. */
function randomIndex(max: number): number {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer);
  while (buffer[0] >= limit);
  return buffer[0] % max;
}

export function generatePassword(options: GeneratorOptions = DEFAULT_GENERATOR): string {
  const sets = [
    ...(options.letters ? [UPPER, LOWER] : []),
    ...(options.digits ? [DIGITS] : []),
    ...(options.symbols ? [SYMBOLS] : []),
  ];
  if (sets.length === 0) throw new Error('Harf, rakam ya da işaretten en az birini seç.');
  const all = sets.join('');
  for (;;) {
    let password = '';
    for (let i = 0; i < options.length; i++) password += all[randomIndex(all.length)];
    // Seçilen her türden en az bir karakter; rastgele çıkan 4567 gibi dizi de istenmez
    const complete = sets.every((set) => [...password].some((c) => set.includes(c)));
    if (complete && !isGuessable(password)) return password;
  }
}
