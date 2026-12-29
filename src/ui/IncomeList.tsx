/** Seçilen dönemin gelirleri, önceki dönemlerden alınmayanlar ve silinenler. */
import * as D from '../domain/date';
import { formatMoneyShort } from '../domain/money';
import { describeRecurrence } from '../domain/recurrence';
import { OVERDUE_LOOKBACK_DAYS } from '../domain/schedule';
import { totalsByCurrency } from '../domain/stats';
import type { Occurrence } from '../domain/types';
import type { Store } from '../store';
import { Button } from './components';
import { TotalsBox, type Range } from './DateRange';

const GRID = 'space-y-2 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0';

export function IncomeList({
  store,
  range,
  showLate,
  row,
}: {
  store: Store;
  range: Range;
  /** İçinde bulunulan dönemde, daha önceden alınmayan gelirler de gösterilir. */
  showLate: boolean;
  row: (occurrence: Occurrence) => React.ReactNode;
}) {
  const list = store.incomeRangeFor(range.from, range.to);
  const late = showLate
    ? store
        .incomeRangeFor(D.addDays(range.from, -OVERDUE_LOOKBACK_DAYS), D.addDays(range.from, -1))
        .filter((o) => o.overdue)
    : [];
  const trashed = store.incomes.filter((i) => i.deletedAt);

  return (
    <div className="space-y-6">
      {late.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-danger">
            Önceki dönemlerden alınmayan ({late.length})
          </h3>
          <div className={GRID}>{late.map(row)}</div>
        </section>
      )}

      {list.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-muted">Bu dönemin gelirleri ({list.length})</h3>
          <div className={GRID}>{list.map(row)}</div>
          <TotalsBox
            label={`Toplam (${list.length} gelir)`}
            totals={totalsByCurrency(list)}
            split
            income
          />
        </section>
      )}

      {trashed.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-muted">
            Silinen gelirler ({trashed.length}) — 30 gün sonra kalıcı silinir
          </h3>
          <div className={GRID}>
            {trashed.map((income) => (
              <div
                key={income.id}
                className="rounded-2xl border border-line bg-surface p-3.5 opacity-70"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 truncate font-medium">{income.title}</p>
                  {typeof income.amount === 'number' && (
                    <p className="shrink-0 font-semibold">
                      {formatMoneyShort(income.amount, income.currency)}
                    </p>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">{describeRecurrence(income)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => store.restoreIncome(income)}>
                    ↩ Geri al
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => store.purgeIncome(income.id)}>
                    Kalıcı sil
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
