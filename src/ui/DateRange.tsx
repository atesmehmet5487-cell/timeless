/** Tarih aralığı süzgeci ve listenin altındaki toplam. */
import type { CurrencyTotal } from '../domain/stats';
import { formatMoneyShort } from '../domain/money';
import type { ISODate } from '../domain/types';
import { inputClass } from './components';

export interface Range {
  from: ISODate;
  to: ISODate;
}

export function DateRangeInputs({
  range,
  onChange,
}: {
  range: Range | null;
  onChange: (range: Range) => void;
}) {
  // Ters seçimde öbür uç da aynı güne gelir; aralık hiçbir zaman boş kalmaz
  const setFrom = (from: ISODate) =>
    from && onChange({ from, to: !range || range.to < from ? from : range.to });
  const setTo = (to: ISODate) =>
    to && onChange({ from: !range || range.from > to ? to : range.from, to });

  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Başlangıç</span>
        <input
          type="date"
          aria-label="Başlangıç tarihi"
          className={inputClass}
          value={range?.from ?? ''}
          onChange={(e) => setFrom(e.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Bitiş</span>
        <input
          type="date"
          aria-label="Bitiş tarihi"
          className={inputClass}
          value={range?.to ?? ''}
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
    </div>
  );
}

export function TotalsBox({
  label,
  totals,
  split,
  income,
}: {
  label: string;
  totals: CurrencyTotal[];
  /** Ödenen ve kalan ayrı gösterilsin mi? */
  split: boolean;
  /** Gelir listesinin toplamı mı? */
  income?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-surface-2 p-3.5">
      <p className="text-sm font-semibold">{label}</p>
      <div className="tnum text-right">
        {totals.length === 0 && <p className="font-semibold">{formatMoneyShort(0, 'TRY')}</p>}
        {totals.map((row) => (
          <div key={row.currency}>
            <p className="text-lg font-semibold leading-tight">
              {formatMoneyShort(row.total, row.currency)}
            </p>
            {split && (
              <p className="text-xs text-muted">
                <span className="text-ok">
                  {formatMoneyShort(row.paid, row.currency)} {income ? 'alındı' : 'ödendi'}
                </span>
                {' · '}
                {formatMoneyShort(row.pending, row.currency)} {income ? 'bekleniyor' : 'kaldı'}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
