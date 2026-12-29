/** Gelir ya da giderde bir kategoriye tıklanınca açılan liste. */
import { useState } from 'react';
import * as D from '../domain/date';
import { categoryKind } from '../domain/category';
import { formatMoneyShort } from '../domain/money';
import { categoryOccurrences, totalsByCurrency } from '../domain/stats';
import type { Store } from '../store';
import { Sheet } from './components';
import { DateRangeInputs, TotalsBox, type Range } from './DateRange';

export function CategorySheet({
  store,
  category,
  initial,
  onClose,
}: {
  store: Store;
  category: { id: string; label: string };
  /** Gider ekranındaki dönem. */
  initial: Range;
  onClose: () => void;
}) {
  const [range, setRange] = useState(initial);
  const income = categoryKind(category.id) === 'income';
  const word = income ? 'gelir' : 'ödeme';
  const list = categoryOccurrences(
    income ? store.incomes : store.payments,
    store.overrides,
    category.id,
    range.from,
    range.to,
    {
      today: store.today,
      currency: store.settings.defaultCurrency,
      categories: store.settings,
    },
  );

  return (
    <Sheet open title={category.label} onClose={onClose}>
      <DateRangeInputs range={range} onChange={setRange} />

      <ul className="my-4 divide-y divide-line">
        {list.map((o) => (
          <li
            key={`${o.paymentId}-${o.originalDate}`}
            className={`flex items-baseline gap-3 py-2 text-sm ${o.overdue ? 'text-danger' : ''}`}
          >
            <span className="tnum shrink-0 text-xs">{D.formatShortTR(o.date)}</span>
            <span className="min-w-0 flex-1 break-words">
              {o.payment.title}
              {o.overdue && ' (gecikmeli)'}
              {o.status === 'paid' && (
                <span className="text-xs text-ok"> {income ? 'alındı' : 'ödendi'}</span>
              )}
            </span>
            <span className="tnum shrink-0 font-semibold">
              {typeof o.payment.amount === 'number'
                ? formatMoneyShort(o.payment.amount, o.payment.currency)
                : '—'}
            </span>
          </li>
        ))}
        {list.length === 0 && (
          <li className="py-6 text-center text-sm text-muted">Bu tarihlerde {word} yok.</li>
        )}
      </ul>

      <div className="pb-5">
        <TotalsBox
          label={`Toplam (${list.length} ${word})`}
          totals={totalsByCurrency(list)}
          split
          income={income}
        />
      </div>
    </Sheet>
  );
}
