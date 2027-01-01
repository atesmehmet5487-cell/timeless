/**
 * Ana ekran: üstte ay takvimi, altında seçili günün gelirleri ve ödemeleri, ayrı
 * listelerde. Gecikmiş kalemler bugünün listesinde ayrı bir blokta, üstte durur.
 */
import * as D from '../domain/date';
import type { EntryKind } from '../domain/category';
import type { DayPlan } from '../domain/schedule';
import { summarizeCashflow, totalsByCurrency } from '../domain/stats';
import type { ISODate, Occurrence } from '../domain/types';
import type { Store } from '../store';
import { MonthCards } from './Charts';
import { AddButton, EmptyState } from './components';
import { TotalsBox } from './DateRange';
import { MonthCalendar } from './MonthCalendar';

export function TodayScreen({
  store,
  date,
  month,
  onChangeDate,
  onChangeMonth,
  onAdd,
  row,
}: {
  store: Store;
  date: ISODate;
  month: ISODate;
  onChangeDate: (date: ISODate) => void;
  onChangeMonth: (month: ISODate) => void;
  onAdd: (kind: EntryKind) => void;
  row: (occurrence: Occurrence, kind: EntryKind) => React.ReactNode;
}) {
  const expenses = store.planFor(date);
  const incomes = store.incomePlanFor(date);
  const empty = [expenses, incomes].every((p) => p.items.length + p.overdue.length === 0);
  const isToday = date === store.today;
  const monthRange = [D.startOfMonth(month), D.lastDayOfMonth(month)] as const;
  const monthOccurrences = [...store.incomeRangeFor(...monthRange), ...store.rangeFor(...monthRange)];
  const monthStats = summarizeCashflow(
    store.incomes,
    store.payments,
    store.overrides,
    'month',
    month,
    {
      today: store.today,
      currency: store.settings.defaultCurrency,
      categories: store.settings,
    },
  );
  const overdue =
    totalsByCurrency(store.planFor(store.today).overdue).find(
      (row) => row.currency === store.settings.defaultCurrency,
    )?.pending ?? 0;
  /**
   * Göreli ifade yalnızca yakın günlerde anlamlı; uzaklarda
   * formatRelativeTR tam tarihi döndürüyor ve başlıkla tekrar ediyordu.
   */
  const offset = D.diffDays(store.today, date);
  const relative =
    Math.abs(offset) <= 7 ? D.formatRelativeTR(date, store.today) : null;

  return (
    <div className="lg:space-y-6">
    {/* Telefonda takvim ilk sırada kalsın diye ay özeti yalnızca geniş ekranda */}
    <section className="hidden space-y-3 lg:block">
      <h1 className="px-1 text-2xl font-bold tracking-tight">{monthStats.label}</h1>
      <MonthCards stats={monthStats} overdue={overdue} />
    </section>
    <div className="space-y-4 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0">
      {/* Sol sütun: takvim (masaüstünde sabit genişlik) */}
      <div className="lg:sticky lg:top-2">
      <MonthCalendar
        month={month}
        selected={date}
        today={store.today}
        occurrences={monthOccurrences}
        onSelect={onChangeDate}
        onMonthChange={onChangeMonth}
      />
      </div>

      {/* Sağ sütun: seçili günün listesi */}
      <div className="space-y-4">
      <div className="px-1">
        <h2 className="text-[17px] font-semibold leading-tight">Gelir ve Ödeme Planı</h2>
        <p className="mt-0.5 text-xs text-muted">
          {D.formatLongTR(date, false)} · {D.weekdayNameTR(date)}
          {relative && ` · ${relative}`}
        </p>
      </div>

      {empty ? (
        <EmptyState
          icon="🗓"
          title={isToday ? 'Bugün gelir ya da ödeme yok' : 'Bu güne gelir ya da ödeme yok'}
          hint={`${D.formatLongTR(date, false)} için kayıt ekleyebilirsin.`}
          action={
            <div className="flex justify-center gap-4">
              <AddButton kind="income" onClick={() => onAdd('income')}>
                Gelir ekle
              </AddButton>
              <AddButton kind="expense" onClick={() => onAdd('expense')}>
                Ödeme ekle
              </AddButton>
            </div>
          }
        />
      ) : (
        <PlanLists incomes={incomes} expenses={expenses} row={row} />
      )}
      </div>
    </div>
    </div>
  );
}

const LISTS = {
  income: { title: 'Gelirler', word: 'gelir' },
  expense: { title: 'Ödemeler', word: 'ödeme' },
} as const;

/** Gelirler ve ödemeler alt alta, her birinin kendi toplamıyla; boş olan gösterilmez. */
export function PlanLists({
  incomes,
  expenses,
  row,
}: {
  incomes: DayPlan;
  expenses: DayPlan;
  row: (occurrence: Occurrence, kind: EntryKind) => React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      {([['income', incomes], ['expense', expenses]] as const).map(([kind, plan]) => {
        const all = [...plan.overdue, ...plan.items];
        if (all.length === 0) return null;
        const { title, word } = LISTS[kind];
        return (
          <section key={kind} className="space-y-2">
            <h3 className="px-1 text-sm font-semibold">
              {title} ({all.length})
            </h3>
            {plan.overdue.length > 0 && (
              <p className="px-1 text-xs font-semibold uppercase tracking-wide text-danger">
                Gecikmeli · {plan.overdue.length}
              </p>
            )}
            {plan.overdue.map((o) => row(o, kind))}
            {plan.overdue.length > 0 && plan.items.length > 0 && (
              <p className="px-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Bu gün
              </p>
            )}
            {plan.items.map((o) => row(o, kind))}
            <TotalsBox
              label={`Toplam (${all.length} ${word})`}
              totals={totalsByCurrency(all)}
              split
              income={kind === 'income'}
            />
          </section>
        );
      })}
    </div>
  );
}
