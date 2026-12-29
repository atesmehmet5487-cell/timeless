/**
 * Bir ödeme satırı.
 *
 * Bütün işlemler altındaki düğmelerdedir: Ertele, Düzenle, Geri al, Ödendi.
 */
import * as D from '../domain/date';
import { formatMoneyShort } from '../domain/money';
import { categoryLabel, type CategorySettings, type EntryKind } from '../domain/category';
import { formatIban } from '../domain/iban';
import type { Occurrence } from '../domain/types';
import { Button } from './components';

const STATUS_STYLE: Record<Occurrence['status'], string> = {
  pending: 'border-line',
  paid: 'border-ok/40 bg-ok/5',
  deferred: 'border-warn/40 bg-warn/5',
  skipped: 'border-line opacity-50',
};

export function OccurrenceRow({
  occurrence,
  categories,
  onPaid,
  onDefer,
  onEdit,
  onUndo,
  onCopyIban,
  kind = 'expense',
}: {
  occurrence: Occurrence;
  categories: CategorySettings;
  /** IBAN'ı panoya kopyalar. */
  onCopyIban?: (iban: string) => void;
  onPaid: () => void;
  onDefer: () => void;
  onEdit: () => void;
  /** Bu satırda geri alınacak bir işlem varsa verilir; yoksa düğme soluk durur. */
  onUndo?: () => void;
  /** Gelirde "ödendi" yerine "alındı" yazar. */
  kind?: EntryKind;
}) {
  const { payment, status, overdue, movedFrom, date } = occurrence;
  const paid = status === 'paid';
  const income = kind === 'income';
  const done = income ? 'alındı' : 'ödendi';
  // Ödenen borcun üstü çizilir; alınan gelir ise duruyor, çizilmez
  const paidText = income ? '' : 'text-muted line-through';

  return (
    <div
      className={`rounded-2xl border bg-surface p-3.5 ${STATUS_STYLE[status]} ${
        overdue ? 'border-danger/50' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p
            className={`flex gap-1.5 font-medium ${
              paid ? paidText : overdue ? 'text-danger' : ''
            }`}
          >
            <span className="truncate">
              {payment.no !== undefined && (
                <span className={`tnum ${overdue ? '' : 'text-muted'}`}>{payment.no}. </span>
              )}
              {payment.title}
            </span>
            {overdue && <span className="shrink-0">(gecikmeli)</span>}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span>{categoryLabel(payment.category, categories)}</span>
            <span>·</span>
            <span>{D.formatShortTR(date)}</span>
            {payment.remindAt && <span>· {payment.remindAt}</span>}
            <span className={paid ? 'text-ok' : overdue ? 'text-danger' : 'text-muted'}>
              · {paid ? done : income ? 'alınmadı' : 'ödenmedi'}
            </span>
            {movedFrom && (
              <span className="rounded-md bg-warn/15 px-1.5 py-0.5 text-warn">
                {paid
                  ? `asıl günü ${D.formatShortTR(movedFrom)}`
                  : `${D.formatShortTR(movedFrom)} tarihinden ertelendi`}
              </span>
            )}
            {overdue && (
              <span className="rounded-md bg-danger/15 px-1.5 py-0.5 font-medium text-danger">
                {D.diffDays(date, D.today())} gün gecikti
              </span>
            )}
          </p>
        </div>

        {typeof payment.amount === 'number' && (
          <p
            className={`shrink-0 font-semibold ${
              paid ? paidText : overdue ? 'text-danger' : ''
            }`}
          >
            {formatMoneyShort(payment.amount, payment.currency)}
          </p>
        )}
      </div>

      {payment.iban && (
        <button
          onClick={() => onCopyIban?.(payment.iban!)}
          title="IBAN'ı kopyala"
          className="tnum mt-2 block max-w-full truncate rounded-lg bg-surface-2 px-2 py-1 text-left text-[11px] text-ink-soft transition hover:text-accent"
        >
          🏦 {formatIban(payment.iban)}
        </button>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {!paid && (
          <Button size="sm" onClick={onDefer}>
            ↪ Ertele
          </Button>
        )}
        <Button size="sm" onClick={onEdit}>
          ✎ Düzenle
        </Button>
        <Button size="sm" disabled={!onUndo} onClick={() => onUndo?.()}>
          ↩ Geri al
        </Button>
        {!paid && (
          <Button size="sm" variant="primary" onClick={onPaid}>
            ✓ {income ? 'Alındı' : 'Ödendi'}
          </Button>
        )}
      </div>
    </div>
  );
}
