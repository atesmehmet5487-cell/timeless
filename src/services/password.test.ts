import { describe, expect, it } from 'vitest';
import {
  generatePassword,
  isGuessable,
  isValidVaultPassword,
  passwordRules,
  passwordStrength,
} from './password';
import { createVault, openVault } from './vault';

describe('kasa şifresi kuralları', () => {
  it('her eksik kural ayrı ayrı görünür', () => {
    const failed = (p: string) => passwordRules(p).filter((r) => !r.ok).length;
    expect(failed('kuş72x')).toBe(0);
    expect(failed('kuş72')).toBe(1); // 5 hane
    expect(failed('kuş72xy')).toBe(1); // 7 hane
    expect(failed('kuşlar')).toBe(1);
    expect(failed('729416')).toBe(1);
    expect(failed('')).toBe(4);
  });

  it('Türkçe harf ve işaret kullanılabilir', () => {
    expect(isValidVaultPassword('Çğ!ö72')).toBe(true);
  });

  it('kurala uysa bile kolay tahmin edilen reddedilir', () => {
    for (const p of ['ab1234', '4321ev', 'aaaa72', 'a1a1a1', 'qwer72']) {
      expect(isGuessable(p), p).toBe(true);
      expect(isValidVaultPassword(p), p).toBe(false);
    }
    for (const p of [
      'Şifre!7294Kx',
      'ŞİFRE!7294kx',
      'Qwerty!7294',
      'Kaaaa!7294x',
      'Ab1!Ab1!Ab1!',
      'Galatasaray!19x',
    ]) {
      expect(isGuessable(p), p).toBe(true);
      expect(passwordStrength(p), p).toBe('zayıf');
    }
  });

  it('eski kurallarla kurulmuş kasalar açılmaya devam eder', async () => {
    for (const old of ['123456', 'Mavi!Kuş72x']) {
      const { meta } = await createVault(old);
      expect(await openVault(meta, old)).not.toBeNull();
      expect(isValidVaultPassword(old)).toBe(false);
    }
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
      expect(passwordStrength(p), p).toBe('güçlü');
    }
    expect(new Set(made).size).toBe(200);
  });

  it('yalnızca seçilen türleri kullanır; hiçbiri seçilmezse hata verir', () => {
    const only = { length: 12, letters: false, digits: true, symbols: false };
    expect(generatePassword(only)).toMatch(/^[2-9]{12}$/);
    expect(() => generatePassword({ ...only, digits: false })).toThrow();
  });
});
