import { describe, expect, it } from 'vitest';
import { missingNumbers, nextNumber, withNumbers } from './numbering';
import { createPayment } from './payment';
import { dayPlan } from './schedule';
import type { Payment } from './types';

const DAY = '2026-12-25';

function entry(title: string, minute: number, extra: Partial<Payment> = {}): Payment {
  const now = new Date(Date.UTC(2026, 11, 25, 9, minute));
  return {
    ...createPayment({ title, recurrence: { type: 'once', date: DAY } }, undefined, now),
    ...extra,
  };
}

describe('sıra numarası', () => {
  it('eski kayıtları giriş sırasına göre numaralar', () => {
    const list = [entry('Ziraat', 3), entry('Vergi', 1), entry('Akbank', 2)];
    const numbered = withNumbers(list, missingNumbers(list));
    expect(numbered.map((p) => [p.no, p.title])).toEqual([
      [1, 'Vergi'],
      [2, 'Akbank'],
      [3, 'Ziraat'],
    ]);
    expect(missingNumbers(numbered)).toEqual([]);
  });

  it('günün listesi alfabeye ya da saate değil, giriş sırasına göre dizilir', () => {
    const titles = ['Ziraat', 'Vergi', 'Kira', 'Akbank'];
    const list = titles.map((t, i) => entry(t, i, { no: i + 1, remindAt: i === 3 ? '08:00' : '18:00' }));
    expect(dayPlan([...list].reverse(), [], DAY, DAY).items.map((o) => o.payment.title)).toEqual(titles);
  });

  it('10. kayıt 2. kayıttan sonra gelir ve silinen numara yeniden verilmez', () => {
    const list = [entry('On', 1, { no: 10, deletedAt: 'x' }), entry('İki', 2, { no: 2 })];
    expect(withNumbers(list, []).map((p) => p.no)).toEqual([2, 10]);
    expect(nextNumber(list)).toBe(11);
  });

  it('iki cihaz aynı numarayı verdiyse önce girilen korur', () => {
    const list = [entry('Sonraki', 5, { no: 1 }), entry('Önceki', 1, { no: 1 })];
    expect(missingNumbers(list)).toEqual([{ id: list[0].id, no: 2 }]);
  });
});
