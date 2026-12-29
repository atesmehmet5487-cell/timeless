import { describe, expect, it } from 'vitest';
import {
  generatePassword,
  isGuessable,
  isStrongPassword,
  passwordRules,
  passwordStrength,
} from './password';
import { createVault, openVault } from './vault';

describe('kasa şifresi kuralları', () => {
  it('her eksik kural ayrı ayrı görünür', () => {
    const failed = (p: string) => passwordRules(p).filter((r) => !r.ok).length;
    expect(failed('Mavi!Kuş72x')).toBe(0);
    expect(failed('Mavi!Ku72')).toBe(1); // 9 karakter
    expect(failed('mavi!kuş72x')).toBe(1);
    expect(failed('MAVİ!KUŞ72X')).toBe(1);
    expect(failed('Mavi!Kuşlar')).toBe(1);
    expect(failed('MaviKuş7294')).toBe(1);
    expect(failed('')).toBe(6);
  });

  it('Türkçe harfler büyük ve küçük harf sayılır', () => {
    expect(isStrongPassword('ÇĞ!öşü72904')).toBe(true);
  });

  it('kurala uysa bile kolay tahmin edilen reddedilir', () => {
    for (const p of [
      'Ab!1234xyzK',
      'Kedi!4321Ev',
      'Şifre!7294Kx',
      'ŞİFRE!7294kx',
      'Qwerty!7294',
      'Kaaaa!7294x',
      'Ab1!Ab1!Ab1!',
      'Galatasaray!19x',
    ]) {
      expect(isGuessable(p), p).toBe(true);
      expect(isStrongPassword(p), p).toBe(false);
    }
  });

  it('eski kısa şifreyle kurulmuş kasa açılmaya devam eder', async () => {
    const { meta } = await createVault('123456');
    expect(await openVault(meta, '123456')).not.toBeNull();
    expect(isStrongPassword('123456')).toBe(false);
  });
});

describe('şifre gücü', () => {
  it('zayıf, orta, güçlü', () => {
    expect(passwordStrength('123456')).toBe('zayıf');
    expect(passwordStrength('kelebekler')).toBe('zayıf');
    expect(passwordStrength('kelebek729')).toBe('orta');
    expect(passwordStrength('Mavi!Kuş72x')).toBe('güçlü');
  });
});

describe('şifre üretici', () => {
  it('istenen uzunlukta, seçilen her türü içeren, güçlü ve farklı şifre üretir', () => {
    const made = Array.from({ length: 200 }, () => generatePassword());
    for (const p of made) {
      expect(p).toHaveLength(16);
      expect(isStrongPassword(p), p).toBe(true);
    }
    expect(new Set(made).size).toBe(200);
  });

  it('yalnızca seçilen türleri kullanır; hiçbiri seçilmezse hata verir', () => {
    const only = { length: 12, letters: false, digits: true, symbols: false };
    expect(generatePassword(only)).toMatch(/^[2-9]{12}$/);
    expect(() => generatePassword({ ...only, digits: false })).toThrow();
  });
});
