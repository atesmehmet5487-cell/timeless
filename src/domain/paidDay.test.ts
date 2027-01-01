import { describe, expect, it } from 'vitest';
import { createPayment } from './payment';
import { buildOccurrences, dayPlan, isOldPaid, makeOverride } from './schedule';
import { summarizePeriod } from './stats';

const TODAY = '2026-12-26';
const DUE = '2026-12-16';
const now = new Date(2026, 11, 26, 14, 0);
const bill = (date = DUE) =>
  createPayment({ title: 'Elektrik', amount: 500, recurrence: { type: 'once', date } });
const pay = (p = bill(), today = TODAY) => {
  const o = [...dayPlan([p], [], today, today).overdue, ...buildOccurrences([p], [], '2026-01-01', '2027-12-31', today)][0];
  return { p, override: makeOverride(o, { status: 'paid' }, now) };
};

describe('ödenen kayıt kendi gününde durur', () => {
  it('dünün ödemesi bugün işaretlenince bugüne gelmez, dünde kalır', () => {
    const { p, override } = pay(bill('2026-12-25'));
    const today = dayPlan([p], [override], TODAY, TODAY);
    expect([...today.overdue, ...today.items]).toHaveLength(0);
    expect(dayPlan([p], [override], '2026-12-25', TODAY).items).toMatchObject([{ status: 'paid' }]);
  });

  it('dünden bugüne ertelenen: ödenmemişken de ödenince de bugünde', () => {
    const p = bill('2026-12-25');
    const [o] = buildOccurrences([p], [], '2026-12-25', '2026-12-25', TODAY);
    const deferred = makeOverride(o, { status: 'deferred', deferredTo: TODAY }, now);
    const plan = dayPlan([p], [deferred], TODAY, TODAY);
    expect(plan.items).toMatchObject([{ status: 'deferred', movedFrom: '2026-12-25' }]);
    const paid = makeOverride(plan.items[0], { status: 'paid' }, now);
    expect(dayPlan([p], [paid], TODAY, TODAY).items).toMatchObject([{ status: 'paid' }]);
    expect(dayPlan([p], [paid], '2026-12-25', TODAY).items).toHaveLength(0);
  });

  it('10 gün geciken ödeme bugün ödenince kendi gününde görünür', () => {
    const { p, override } = pay();
    const plan = dayPlan([p], [override], TODAY, TODAY);
    expect(plan.overdue).toHaveLength(0);
    expect(plan.items).toHaveLength(0);
    const [own] = dayPlan([p], [override], DUE, TODAY).items;
    expect(own).toMatchObject({ status: 'paid', date: DUE, overdue: false });
    expect(own.movedFrom).toBeUndefined();
    // Geniş aralıkta iki kez sayılmaz
    expect(buildOccurrences([p], [override], '2026-12-01', '2026-12-31', TODAY)).toHaveLength(1);
  });

  it('gider kendi gününe yazılır', () => {
    const { p, override } = pay();
    const day = (d: string) => summarizePeriod([p], [override], 'day', d, { today: TODAY }).paid;
    expect([day(TODAY), day(DUE)]).toEqual([0, 500]);
  });

  it('erken ödenen de ödendiği günde görünür', () => {
    const { p, override } = pay(bill('2026-12-30'));
    expect(dayPlan([p], [override], TODAY, TODAY).items).toHaveLength(1);
    expect(dayPlan([p], [override], '2026-12-30', TODAY).items).toHaveLength(0);
  });

  it('ödenmeyen gecikmeli kayıt asıl gününde kalır', () => {
    expect(dayPlan([bill()], [], DUE, TODAY).items).toMatchObject([{ overdue: true, date: DUE }]);
  });

  it('gece yarısına yakın ödeme yerel güne yazılır', () => {
    const { p, override } = pay(bill('2026-12-30'));
    const late = { ...override, paidAt: new Date(2026, 11, 26, 0, 30).toISOString() };
    expect(buildOccurrences([p], [late], TODAY, TODAY, TODAY)).toHaveLength(1);
  });

  it('tarihi sonradan değişen kaydın eski işareti geri gelmez', () => {
    const { p, override } = pay(bill('2026-12-30'));
    const moved = { ...p, recurrence: { type: 'once' as const, date: '2026-12-28' } };
    expect(buildOccurrences([moved], [override], TODAY, TODAY, TODAY)).toHaveLength(0);
  });

  it('ertelenip geç ödenen kayıt ertelendiği günde kalır', () => {
    const p = bill();
    const [o] = buildOccurrences([p], [], DUE, DUE, TODAY);
    const deferred = makeOverride(o, { status: 'deferred', deferredTo: '2026-12-20' }, now);
    const [d] = buildOccurrences([p], [deferred], '2026-12-20', '2026-12-20', TODAY);
    const paid = makeOverride(d, { status: 'paid' }, now);
    expect(dayPlan([p], [paid], TODAY, TODAY).items).toHaveLength(0);
    expect(dayPlan([p], [paid], '2026-12-20', TODAY).items).toHaveLength(1);
  });

  it('temizlik yeni ödenen eski kaydı ve erken ödenen gelecek kaydı silmez', () => {
    expect(isOldPaid(pay().override, '2026-12-20')).toBe(false);
    expect(isOldPaid(pay(bill('2026-12-30')).override, '2026-12-28')).toBe(false);
    expect(isOldPaid(pay().override, '2026-12-27')).toBe(true);
  });
});
