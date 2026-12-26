/**
 * Kayıtlı ödeme serileri: düzenleme, arşivleme, çöp kutusu. Tarih seçilince
 * seriler yerine o günlere düşen ödemeler ve toplamları gösterilir.
 */
import { useState } from 'react';
import * as D from '../domain/date';
import { formatMoneyShort } from '../domain/money';
import { describeRecurrence } from '../domain/recurrence';
import { categoryLabel } from '../domain/category';
import { periodRange, totalsByCurrency, type CurrencyTotal } from '../domain/stats';
import type { UndoEntry } from '../domain/undo';
import type { Currency, Occurrence, Payment } from '../domain/types';
import type { Store } from '../store';
import { Button, EmptyState } from './components';
import { DateRangeInputs, TotalsBox, type Range } from './DateRange';

/** Serilerin birer kez sayılmış toplamı. */
function seriesTotals(payments: Payment[]): CurrencyTotal[] {
  const map = new Map<Currency, number>();
  for (const { amount, currency } of payments) {
    if (amount) map.set(currency, (map.get(currency) ?? 0) + amount);
  }
  return [...map].map(([currency, total]) => ({ currency, total, paid: 0, pending: total }));
}

export function PaymentsScreen({
  store,
  onEdit,
  onUndo,
  row,
}: {
  store: Store;
  onEdit: (payment: Payment) => void;
  onUndo: (entry: UndoEntry) => void;
  row: (occurrence: Occurrence) => React.ReactNode;
}) {
  /** null = tümü */
  const [range, setRange] = useState<Range | null>(null);
  const active = store.payments.filter((p) => !p.deletedAt && !p.archivedAt);
  const archived = store.payments.filter((p) => !p.deletedAt && p.archivedAt);
  const trashed = store.payments.filter((p) => p.deletedAt);

  // "Sıradaki" ertelemeleri de hesaba katmalı — bu yüzden seriden değil,
  // gerçek plandan okunuyor.
  const upcoming = store.rangeFor(store.today, D.addDays(store.today, 400));
  const nextByPayment = new Map<string, string>();
  for (const o of upcoming) {
    if (o.status === 'paid' || o.status === 'skipped') continue;
    if (!nextByPayment.has(o.paymentId)) nextByPayment.set(o.paymentId, o.date);
  }

  if (store.payments.length === 0) {
    return <EmptyState icon="📋" title="Henüz kayıt yok" hint="İlk ödemeni ekleyerek başla." />;
  }

  const presets: { label: string; value: Range | null }[] = [
    { label: 'Tümü', value: null },
    ...(
      [
        ['Bugün', 'day'],
        ['Bu hafta', 'week'],
        ['Bu ay', 'month'],
      ] as const
    ).map(([label, kind]) => {
      const { from, to } = periodRange(kind, store.today);
      return { label, value: { from, to } };
    }),
  ];
  const filter = (
    <section className="space-y-3 rounded-card border border-line bg-surface p-3.5">
      <div className="flex gap-1 rounded-xl bg-surface-2 p-1">
        {presets.map(({ label, value }) => (
          <button
            key={label}
            onClick={() => setRange(value)}
            className={`flex-1 rounded-lg py-2 text-xs font-medium transition ${
              range?.from === value?.from && range?.to === value?.to
                ? 'bg-surface text-ink shadow-sm'
                : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <DateRangeInputs range={range} onChange={setRange} />
    </section>
  );

  if (range) {
    // Yalnızca bugün seçiliyse geçmişten devreden gecikmeliler de listede
    const onlyToday = range.from === store.today && range.to === store.today;
    const plan = store.planFor(store.today);
    const list = onlyToday
      ? [...plan.overdue, ...plan.items]
      : store.rangeFor(range.from, range.to);
    return (
      <div className="space-y-4">
        {filter}
        {list.length === 0 && <EmptyState icon="🗓" title="Bu tarihlerde ödeme yok" />}
        <div className="space-y-2 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">
          {list.map(row)}
        </div>
        <TotalsBox label={`Toplam (${list.length} ödeme)`} totals={totalsByCurrency(list)} split />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {filter}
      <Section title={`Aktif (${active.length})`}>
        {active.map((p) => (
          <PaymentCard
            key={p.id}
            payment={p}
            next={nextByPayment.get(p.id)}
            categoryText={categoryLabel(p.category, store.settings)}
            onEdit={() => onEdit(p)}
            actions={
              <>
                <Button size="sm" onClick={() => store.updatePayment({ ...p, archivedAt: new Date().toISOString() })}>
                  📦 Arşivle
                </Button>
                <Button size="sm" variant="danger" onClick={() => store.trashPayment(p.id)}>
                  🗑 Sil
                </Button>
                <UndoButton entry={store.undoFor(p.id)} onUndo={onUndo} />
              </>
            }
          />
        ))}
      </Section>
      {active.length > 0 && (
        <TotalsBox
          label={`Aktif ${active.length} kaydın toplamı`}
          totals={seriesTotals(active)}
          split={false}
        />
      )}

      {archived.length > 0 && (
        <Section title={`Arşiv (${archived.length})`}>
          {archived.map((p) => (
            <PaymentCard
              key={p.id}
              payment={p}
              next={nextByPayment.get(p.id)}
              categoryText={categoryLabel(p.category, store.settings)}
              onEdit={() => onEdit(p)}
              actions={
                <Button size="sm" onClick={() => store.updatePayment({ ...p, archivedAt: undefined })}>
                  ↩ Geri yükle
                </Button>
              }
            />
          ))}
        </Section>
      )}

      {trashed.length > 0 && (
        <Section title={`Çöp kutusu (${trashed.length}) — 30 gün sonra kalıcı silinir`}>
          {trashed.map((p) => (
            <PaymentCard
              key={p.id}
              payment={p}
              categoryText={categoryLabel(p.category, store.settings)}
              actions={
                <>
                  <Button size="sm" onClick={() => store.restorePayment(p.id)}>
                    ↩ Geri al
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => store.purgePayment(p.id)}>
                    Kalıcı sil
                  </Button>
                </>
              }
            />
          ))}
        </Section>
      )}
    </div>
  );
}

function UndoButton({
  entry,
  onUndo,
}: {
  entry: UndoEntry | undefined;
  onUndo: (entry: UndoEntry) => void;
}) {
  if (!entry) return null;
  return (
    <Button size="sm" onClick={() => onUndo(entry)}>
      ↩ Geri al
    </Button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-muted">{title}</h3>
      <div className="space-y-2 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0">{children}</div>
    </section>
  );
}

function PaymentCard({
  payment,
  next,
  categoryText,
  onEdit,
  actions,
}: {
  payment: Payment;
  /** Ertelemeler hesaba katılmış bir sonraki ödeme günü. */
  next?: string;
  categoryText: string;
  onEdit?: () => void;
  actions: React.ReactNode;
}) {
  return (
    <div className={`rounded-2xl border border-line bg-surface p-3.5 ${payment.deletedAt ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {payment.no !== undefined && <span className="tnum text-muted">{payment.no}. </span>}
            {payment.title}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {describeRecurrence(payment)} · {categoryText}
            {next && <> · sıradaki: {D.formatShortTR(next)}</>}
          </p>
        </div>
        {typeof payment.amount === 'number' && (
          <p className="shrink-0 font-semibold">
            {formatMoneyShort(payment.amount, payment.currency)}
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {onEdit && (
          <Button size="sm" onClick={onEdit}>
            ✎ Düzenle
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}
