/** Gelir: kategoriler, gelir-gider özeti ve belgesi. */
import { describe, expect, it } from 'vitest';
import { draftFromPayment, draftToInput } from '../ui/PaymentSheet';
import {
  categoryKind,
  categoryLabel,
  categoryOptions,
  makeCategoryId,
  removeCategory,
  renameCategory,
  resolveCategory,
} from './category';
import { cashflowToDoc, statsToDoc } from './doc';
import { createPayment, type NewPaymentInput } from './payment';
import { buildOccurrences, makeOverride } from './schedule';
import { summarizeCashflow } from './stats';
import type { Override, Payment } from './types';

const TODAY = '2026-12-29';
const NOW = new Date(2026, 11, 29, 12);
const make = (id: string, over: Partial<NewPaymentInput>): Payment => ({
  ...createPayment(
    { title: id, recurrence: { type: 'once', date: TODAY }, ...over },
    undefined,
    new Date(2026, 10, 1),
  ),
  id,
});
const mark = (p: Payment, date: string, patch: Parameters<typeof makeOverride>[1], now = NOW) =>
  makeOverride(buildOccurrences([p], [], date, date, TODAY)[0], patch, now);

describe('gelir kategorileri', () => {
  it('gelir ve gider listeleri karışmaz', () => {
    const settings = {
      customCategories: [
        { id: makeCategoryId('Faiz', 'income'), label: 'Faiz' },
        { id: makeCategoryId('Nakliye'), label: 'Nakliye' },
      ],
    };
    expect(categoryOptions(settings, 'income').map((o) => o.label)).toEqual([
      'Maaş',
      'Kira Geliri',
      'Müşteri Tahsilatı',
      'Diğer Gelirler',
      'Faiz',
    ]);
    const expense = categoryOptions(settings);
    expect(expense.at(-1)?.label).toBe('Nakliye');
    expect(expense.every((o) => categoryKind(o.id) === 'expense')).toBe(true);
  });

  it('silinen gelir kategorisi "Diğer Gelirler" altında görünür, o silinemez', () => {
    const settings = removeCategory(removeCategory({}, 'gelir-kira'), 'gelir-diger');
    expect(resolveCategory('gelir-kira', settings)).toBe('gelir-diger');
    expect(categoryLabel('gelir-ozel-yok-1', settings)).toBe('Diğer Gelirler');
    expect(categoryOptions(settings, 'income').map((o) => o.id)).toContain('gelir-diger');
    expect(categoryLabel('gelir-maas', renameCategory({}, 'gelir-maas', 'Aylık'))).toBe('Aylık');
  });
});

describe('gelir-gider özeti', () => {
  const rent = make('kira', {
    amount: 1000,
    category: 'gelir-kira',
    recurrence: { type: 'monthly', day: 5, from: '2026-11-01' },
  });
  const client = make('müşteri', { amount: 500, category: 'gelir-tahsilat' });
  const dollars = make('dolar', { amount: 70, currency: 'USD', category: 'gelir-diger' });
  const card = make('kart', { amount: 1200, category: 'kart' });
  const incomes = [rent, client, dollars];
  const summary = (overrides: Override[], kind: 'day' | 'week' | 'month' = 'month') =>
    summarizeCashflow(incomes, [card], overrides, kind, TODAY, { today: TODAY });

  it('işaretlenmeyen gelir alınmış sayılmaz', () => {
    const s = summary([]);
    expect(s.income).toMatchObject({ total: 1500, paid: 0, pending: 1500, overdue: 1000 });
    expect(s).toMatchObject({ netActual: 0, netExpected: 300 });
  });

  it('net, alınandan ödeneni çıkarır; başka para birimi karışmaz', () => {
    const s = summary([
      mark(rent, '2026-12-05', { status: 'paid' }),
      mark(card, TODAY, { status: 'paid' }),
    ]);
    expect(s).toMatchObject({ netActual: -200, netExpected: 300 });
    expect(s.income.otherCurrencies).toEqual([{ currency: 'USD', total: 70 }]);
  });

  it('gün ve haftada yalnızca o dönem; bugün alınan geciken gelir kendi gününde kalır', () => {
    expect(summary([], 'day').income.total).toBe(500);
    expect(summary([], 'week').income.total).toBe(500);
    const received = [mark(rent, '2026-12-05', { status: 'paid' })];
    expect(summary(received, 'day').income).toMatchObject({ total: 500, paid: 0 });
    expect(summary(received, 'month').income).toMatchObject({ total: 1500, paid: 1000 });
  });

  it('gelecek aya ertelenen gelir bu aydan çıkar', () => {
    const s = summary([mark(client, TODAY, { status: 'deferred', deferredTo: '2027-01-10' })]);
    expect(s.income.total).toBe(1000);
  });

  it('belgede gelir ve gider satırları ile net toplamlar vardır', () => {
    const doc = cashflowToDoc(
      summary([mark(client, TODAY, { status: 'paid' }), mark(card, TODAY, { status: 'paid' })]),
      'Ateş',
      TODAY,
    );
    expect(doc.heading).toBe('ATEŞ · ARALIK 2026 GELİR GİDER ÖZETİ');
    expect(doc.rows.map((r) => [r[0].text, r[1].text, r[3].number])).toEqual([
      ['Gelir', 'Kira Geliri', 1000],
      ['Gelir', 'Müşteri Tahsilatı', 500],
      ['Gider', 'Kredi Kartı', 1200],
    ]);
    const totals = Object.fromEntries(doc.totals.map((t) => [t.label, t.number]));
    expect(totals).toEqual({
      'ALINAN GELİR': 500,
      'ÖDENEN GİDER': 1200,
      'NET (GERÇEKLEŞEN)': -700,
      'BEKLENEN GELİR': 1000,
      'KALAN GİDER': 0,
      'NET (BEKLENENLER DAHİL)': 300,
      'DİĞER GELİR (USD)': 70,
    });
    expect(doc.rows.every((r) => r.length === doc.columns.length)).toBe(true);
  });

  it('gelir tablosu kendi sözcüklerini kullanır', () => {
    const doc = statsToDoc(summary([]).income, '', TODAY, 'income');
    expect(doc.heading).toBe('ARALIK 2026 GELİR TABLOSU');
    expect(doc.columns.map((c) => c.label)).toContain('ALINAN');
  });
});

describe('tekrarlayan kaydı düzenleme', () => {
  const rent = make('kira', {
    amount: 1000,
    recurrence: { type: 'monthly', day: 5, from: '2026-01-01' },
  });
  const paid = mark(rent, '2026-10-05', { status: 'paid' }, new Date(2026, 9, 5, 12));
  const october = (recurrence: Payment['recurrence']) =>
    buildOccurrences([{ ...rent, recurrence }], [paid], '2026-10-01', '2026-10-31', TODAY);

  it('yalnızca tutar değişince geçmiş ödemeler yerinde kalır', () => {
    const draft = { ...draftFromPayment(rent), amountText: '1.100' };
    // Eski davranış: başlangıç bugüne çekiliyor, ekim listeden düşüyordu
    expect(october(draftToInput(draft, TODAY).recurrence)).toHaveLength(0);
    expect(october(draftToInput(draft, TODAY, rent.recurrence).recurrence)).toHaveLength(1);
  });

  it('gün değişince yeni kural bugünden başlar', () => {
    const draft = { ...draftFromPayment(rent), day: 10 };
    expect(draftToInput(draft, TODAY, rent.recurrence).recurrence).toEqual({
      type: 'monthly',
      day: 10,
      from: TODAY,
    });
  });
});
