import { describe, expect, it } from 'vitest';
import { safeFileName, whatsappTarget } from './share';

describe('dosya paylaşma', () => {
  it('dosya adı klasör dışına çıkamaz', () => {
    expect(safeFileName('odeme-listesi-2026-12-26.pdf')).toBe('odeme-listesi-2026-12-26.pdf');
    expect(safeFileName('..\\..\\a/b.pdf')).not.toMatch(/[\\/]|^\./);
    expect(safeFileName('..')).toBe('belge');
  });

  it('kişi seçilmediyse sohbet listesini, seçildiyse sohbeti açar; yazı eklemez', () => {
    expect(whatsappTarget(null, true)).toBe('whatsapp://');
    expect(whatsappTarget('905551112233', true)).toBe('whatsapp://send?phone=905551112233');
    expect(whatsappTarget(null, false)).toBe('https://web.whatsapp.com/');
    expect(whatsappTarget('9055&text=x', false)).toBe('https://web.whatsapp.com/send?phone=9055');
  });
});
