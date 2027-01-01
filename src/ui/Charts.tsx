/** Özet kartları ve grafikler. Hesap yapmaz; domain/stats sonuçlarını çizer. */
import * as D from '../domain/date';
import { formatMoneyShort } from '../domain/money';
import { summarizeCashflow, type CashflowStats, type CategoryStat, type PeriodKind } from '../domain/stats';
import type { Currency, ISODate } from '../domain/types';
import type { Store } from '../store';
import { Icon, type IconName } from './icons';

const SLICES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)'];

/** Takvimde görünen ayın özeti; gecikmiş tutar aydan bağımsız, bugüne kadarkinin tamamıdır. */
export function MonthCards({ stats, overdue }: { stats: CashflowStats; overdue: number }) {
  const { income, expense, currency } = stats;
  const cards: [string, number, IconName, string][] = [
    ['Gelir', income.total, 'income', 'var(--s3)'],
    ['Ödeme', expense.total, 'expense', 'var(--s1)'],
    ['Kalan ödeme', expense.pending, 'wait', 'var(--s4)'],
    ['Gecikmiş (tümü)', overdue, 'alert', 'var(--s2)'],
  ];
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      {cards.map(([label, value, icon, color]) => (
        <div key={label} className="kabarik flex items-start justify-between gap-2 rounded-card bg-surface p-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">{label}</p>
            <p className="tnum mt-1 truncate text-lg font-semibold">{formatMoneyShort(value, currency)}</p>
          </div>
          <span className="basik grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ color }}>
            <Icon name={icon} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Giderin kategorilere dağılımı; ilk dördü ayrı, gerisi tek dilimde. */
export function CategoryDonut({ items, currency }: { items: CategoryStat[]; currency: Currency }) {
  const filled = items.filter((item) => item.total > 0);
  const rest = filled.slice(4);
  const slices = filled.slice(0, 4).map(({ id, label, share }) => ({ id, label, share }));
  if (rest.length > 0) {
    slices.push({
      id: 'kalanlar',
      label: 'Diğer kategoriler',
      share: rest.reduce((sum, item) => sum + item.share, 0),
    });
  }
  const total = filled.reduce((sum, item) => sum + item.total, 0);
  const length = 2 * Math.PI * 44;

  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold">Gider dağılımı</h3>
      <p className="text-xs text-muted">Toplam {formatMoneyShort(total, currency)}</p>
      {slices.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted">Bu dönemde gider yok.</p>
      ) : (
        <div className="mt-4 flex items-center gap-4">
          <svg viewBox="0 0 120 120" role="img" aria-label="Gider dağılımı" className="kabarik-k w-28 shrink-0 rounded-full">
            {slices.map((slice, i) => {
              const before = slices.slice(0, i).reduce((sum, s) => sum + s.share, 0);
              const gap = slices.length > 1 ? 2 : 0;
              return (
                <circle
                  key={slice.id}
                  cx="60"
                  cy="60"
                  r="44"
                  fill="none"
                  stroke={SLICES[i]}
                  strokeWidth="15"
                  strokeDasharray={`${Math.max(slice.share * length - gap, 1)} ${length}`}
                  strokeDashoffset={-before * length}
                  transform="rotate(-90 60 60)"
                >
                  <title>{`${slice.label}: %${Math.round(slice.share * 100)}`}</title>
                </circle>
              );
            })}
          </svg>
          <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
            {slices.map((slice, i) => (
              <li key={slice.id} className="flex items-center gap-2 text-ink-soft">
                <span className="h-2.5 w-2.5 shrink-0 rounded" style={{ background: SLICES[i] }} />
                <span className="truncate">{slice.label}</span>
                <b className="tnum ml-auto font-semibold text-ink">%{Math.round(slice.share * 100)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Gelir ve gider, ay ay: yıl görünümünde o yıl, diğerlerinde son altı ay. */
export function MonthlyColumns({ store, kind, anchor }: { store: Store; kind: PeriodKind; anchor: ISODate }) {
  const first =
    kind === 'year' ? D.toISO(D.parts(anchor).year, 1, 1) : D.addMonths(D.startOfMonth(anchor), -5);
  const currency = store.settings.defaultCurrency;
  const months = Array.from({ length: kind === 'year' ? 12 : 6 }, (_, i) => {
    const date = D.addMonths(first, i);
    const stats = summarizeCashflow(store.incomes, store.payments, store.overrides, 'month', date, {
      today: store.today,
      currency,
      categories: store.settings,
    });
    return {
      date,
      name: D.monthNameTR(D.parts(date).month),
      label: stats.label,
      values: [
        ['Gelir', stats.income.total, 'var(--color-income)'],
        ['Gider', stats.expense.total, 'var(--color-accent)'],
      ] as const,
    };
  });
  const max = Math.max(...months.flatMap((m) => m.values.map(([, value]) => value)), 1);

  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Aylık gelir ve gider</h3>
          <p className="text-xs text-muted">{kind === 'year' ? D.parts(anchor).year : 'Son 6 ay'}</p>
        </div>
        <div className="flex gap-3 text-xs text-ink-soft">
          {months[0].values.map(([name, , color]) => (
            <span key={name} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded" style={{ background: color }} />
              {name}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-4 flex h-32 gap-1">
        {months.map((month) => (
          <div key={month.date} className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-1 items-end justify-center gap-0.5 border-b border-line">
              {month.values.map(([name, value, color]) => (
                <div
                  key={name}
                  title={`${month.label} · ${name}: ${formatMoneyShort(value, currency)}`}
                  className="w-3 max-w-[45%] rounded-t"
                  style={{
                    height: value > 0 ? `${Math.max((value / max) * 100, 2)}%` : 0,
                    background: color,
                  }}
                />
              ))}
            </div>
            <p className="mt-1.5 text-center text-[11px] text-muted">{month.name.slice(0, 3)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
