/**
 * Gelir/Gider sekmesi: özet, gelir ve gider görünümleri; dönem seçimi ortaktır.
 *
 * Tablo: seçilen dönemde ne kadar ödeme var, ne kadarı hangi kategoriden.
 *
 * Görselleştirme tek seri (kategori toplamı) olduğu için renk kimlik taşımaz;
 * uzunluk büyüklüğü, yanındaki sayılar kesin değeri verir. Bu yüzden ayrı bir
 * gösterge kutusuna gerek yok.
 */
import { useState } from 'react';
import * as D from '../domain/date';
import type { EntryKind } from '../domain/category';
import { cashflowToDoc, statsToDoc, type DocTable } from '../domain/doc';
import { formatMoneyShort } from '../domain/money';
import {
  PERIOD_LABELS,
  shiftPeriod,
  summarizeCashflow,
  type CashflowStats,
  type CategoryStat,
  type PeriodKind,
  type PeriodStats,
} from '../domain/stats';
import type { Occurrence } from '../domain/types';
import type { Store } from '../store';
import { sendDocument } from '../services/share';
import { CategorySheet } from './CategorySheet';
import { CategoryDonut, MonthlyColumns } from './Charts';
import { Button, EmptyState } from './components';
import { IncomeList } from './IncomeList';

const PERIODS: PeriodKind[] = ['day', 'week', 'month', 'year'];

export type ReportView = 'summary' | EntryKind;

const VIEWS: [ReportView, string][] = [
  ['summary', 'Özet'],
  ['income', 'Gelir'],
  ['expense', 'Gider'],
];

export function ReportScreen({
  store,
  view,
  onChangeView,
  incomeRow,
  onResult,
}: {
  store: Store;
  view: ReportView;
  onChangeView: (view: ReportView) => void;
  incomeRow: (occurrence: Occurrence) => React.ReactNode;
  onResult: (message: string) => void;
}) {
  const [kind, setKind] = useState<PeriodKind>('month');
  const [anchor, setAnchor] = useState(store.today);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<CategoryStat | null>(null);

  const stats = summarizeCashflow(store.incomes, store.payments, store.overrides, kind, anchor, {
    today: store.today,
    currency: store.settings.defaultCurrency,
    categories: store.settings,
  });

  const isCurrent = D.today() >= stats.from && D.today() <= stats.to;
  const owner = store.settings.documentOwner;
  const doc: DocTable =
    view === 'summary'
      ? cashflowToDoc(stats, owner, store.today)
      : statsToDoc(stats[view], owner, store.today, view);

  const run = async (action: () => Promise<{ message: string }>) => {
    setBusy(true);
    try {
      onResult((await action()).message);
    } catch (error) {
      onResult(error instanceof Error ? error.message : 'Belge oluşturulamadı');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-xl bg-surface-2 p-1">
        {VIEWS.map(([value, label]) => (
          <button
            key={value}
            onClick={() => onChangeView(value)}
            className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
              view === value ? 'bg-accent text-white kabarik-k' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Dönem seçimi */}
      <div className="flex gap-1 rounded-xl bg-surface-2 p-1">
        {PERIODS.map((period) => (
          <button
            key={period}
            onClick={() => {
              setKind(period);
              setAnchor(store.today);
            }}
            className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
              kind === period ? 'bg-surface text-ink kabarik-k' : 'text-muted hover:text-ink'
            }`}
          >
            {PERIOD_LABELS[period]}
          </button>
        ))}
      </div>

      {/* Dönem gezinme */}
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" onClick={() => setAnchor(shiftPeriod(kind, anchor, -1))}>
          ‹
        </Button>
        <div className="text-center">
          <p className="text-sm font-semibold">{stats.label}</p>
          {!isCurrent && (
            <button className="text-[11px] text-accent" onClick={() => setAnchor(store.today)}>
              bu döneme dön
            </button>
          )}
        </div>
        <Button size="sm" onClick={() => setAnchor(shiftPeriod(kind, anchor, 1))}>
          ›
        </Button>
      </div>

      {view === 'summary' ? (
        <SummaryView store={store} stats={stats} anchor={anchor} onOpen={setOpened} />
      ) : (
        <StatsView stats={stats[view]} kind={view} onOpen={setOpened} />
      )}

      {view === 'income' && (
        <IncomeList
          store={store}
          range={{ from: stats.from, to: stats.to }}
          showLate={isCurrent}
          row={incomeRow}
        />
      )}

      {/* Çıktılar */}
      <div className="flex gap-2">
        <Button
          variant="primary"
          size="lg"
          full
          disabled={busy}
          onClick={() => run(() => sendDocument('pdf', doc))}
        >
          📄 PDF
        </Button>
        <Button
          variant="primary"
          size="lg"
          full
          disabled={busy}
          onClick={() => run(() => sendDocument('excel', doc))}
        >
          📊 Excel
        </Button>
      </div>

      {opened && (
        <CategorySheet
          store={store}
          category={opened}
          initial={{ from: stats.from, to: stats.to }}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

/** Tek yönün (gelir ya da gider) toplamı ve kategori dağılımı. */
function StatsView({
  stats,
  kind,
  onOpen,
}: {
  stats: PeriodStats;
  kind: EntryKind;
  onOpen: (item: CategoryStat) => void;
}) {
  const { currency } = stats;
  const income = kind === 'income';
  const word = income ? 'gelir' : 'ödeme';
  return (
      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
      {/* Toplam */}
      <section className="rounded-card border border-line bg-surface p-4">
        <p className="text-xs text-muted">{income ? 'Dönem geliri' : 'Dönem gideri'}</p>
        <p className="tnum mt-1 text-3xl font-semibold leading-none">
          {formatMoneyShort(stats.total, currency)}
        </p>
        <p className="mt-1.5 text-xs text-muted">
          {stats.count} {word} · günlük ortalama {formatMoneyShort(stats.dailyAverage, currency)}
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3">
          <Stat label={income ? 'Alındı' : 'Ödendi'} value={formatMoneyShort(stats.paid, currency)} tone="ok" />
          <Stat label={income ? 'Beklenen' : 'Kalan'} value={formatMoneyShort(stats.pending, currency)} tone="ink" />
          <Stat
            label="Gecikmiş"
            value={formatMoneyShort(stats.overdue, currency)}
            tone={stats.overdue > 0 ? 'danger' : 'muted'}
          />
        </div>

        {stats.otherCurrencies.length > 0 && (
          <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
            Ayrıca:{' '}
            {stats.otherCurrencies
              .map((other) => formatMoneyShort(other.total, other.currency))
              .join(' · ')}
          </p>
        )}
      </section>

      {/* Kategori dağılımı */}
      {stats.byCategory.length > 0 ? (
        <section className="rounded-card border border-line bg-surface p-4">
          <h3 className="mb-3 text-sm font-semibold">Kategoriye göre</h3>
          <div className="space-y-3">
            {stats.byCategory.map((item) => (
              <CategoryBar
                key={item.id}
                item={item}
                currency={currency}
                kind={kind}
                onOpen={() => onOpen(item)}
              />
            ))}
          </div>
        </section>
      ) : (
        <EmptyState
          icon="📊"
          title={`Bu dönemde ${word} yok`}
          hint={`Başka bir döneme geçebilir ya da yeni ${word} ekleyebilirsin.`}
        />
      )}

    </div>
  );
}

/** Gelir ile gider yan yana, altında net. */
function SummaryView({
  store,
  stats,
  anchor,
  onOpen,
}: {
  store: Store;
  stats: CashflowStats;
  anchor: string;
  onOpen: (item: CategoryStat) => void;
}) {
  const { income, expense, currency, netActual, netExpected } = stats;
  const sides = [
    { kind: 'income', title: 'Gelir', data: income, done: 'Alındı', left: 'Beklenen' },
    { kind: 'expense', title: 'Gider', data: expense, done: 'Ödendi', left: 'Kalan' },
  ] as const;
  const netTone = (value: number) => (value < 0 ? 'danger' : 'ok');

  return (
    <div className="space-y-4 lg:space-y-6">
      <div className="space-y-4 lg:grid lg:grid-cols-3 lg:gap-6 lg:space-y-0">
      <section className="rounded-card border border-line bg-surface p-4">
        <p className="text-xs text-muted">Net (alınan gelir − ödenen gider)</p>
        <p
          className={`tnum mt-1 text-3xl font-semibold leading-none ${
            netActual < 0 ? 'text-danger' : 'text-ok'
          }`}
        >
          {formatMoneyShort(netActual, currency)}
        </p>
        <div className="mt-4 border-t border-line pt-3">
          <Stat
            label="Beklenen gelir ve kalan ödemeler de olunca"
            value={formatMoneyShort(netExpected, currency)}
            tone={netTone(netExpected)}
          />
        </div>
      </section>
      <CategoryDonut items={expense.byCategory} currency={currency} />
      <MonthlyColumns store={store} kind={stats.kind} anchor={anchor} />
      </div>

      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
        {sides.map(({ kind, title, data, done, left }) => (
          <section key={kind} className="rounded-card border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold">{title}</h3>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Stat label="Toplam" value={formatMoneyShort(data.total, currency)} tone="ink" />
              <Stat label={done} value={formatMoneyShort(data.paid, currency)} tone="ok" />
              <Stat label={left} value={formatMoneyShort(data.pending, currency)} tone="ink" />
            </div>
            {data.otherCurrencies.length > 0 && (
              <p className="mt-3 text-xs text-muted">
                Nete katılmayan:{' '}
                {data.otherCurrencies
                  .map((other) => formatMoneyShort(other.total, other.currency))
                  .join(' · ')}
              </p>
            )}
            <div className="mt-3 space-y-3 border-t border-line pt-3">
              {data.byCategory.map((item) => (
                <CategoryBar
                  key={item.id}
                  item={item}
                  currency={currency}
                  kind={kind}
                  onOpen={() => onOpen(item)}
                />
              ))}
              {data.byCategory.length === 0 && (
                <p className="py-3 text-center text-sm text-muted">Bu dönemde kayıt yok.</p>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'ok' | 'ink' | 'danger' | 'muted';
}) {
  const tones = {
    ok: 'text-ok',
    ink: 'text-ink',
    danger: 'text-danger',
    muted: 'text-muted',
  };
  return (
    <div>
      <p className="text-[11px] text-muted">{label}</p>
      <p className={`tnum mt-0.5 text-sm font-semibold ${tones[tone]}`}>{value}</p>
    </div>
  );
}

function CategoryBar({
  item,
  currency,
  kind,
  onOpen,
}: {
  item: CategoryStat;
  currency: 'TRY' | 'USD' | 'EUR';
  kind: EntryKind;
  onOpen: () => void;
}) {
  const percent = Math.round(item.share * 100);
  const income = kind === 'income';
  return (
    <button
      onClick={onOpen}
      title={`${item.label}: ${formatMoneyShort(item.total, currency)} (%${percent}) — listeyi göster`}
      className="-mx-2 block w-[calc(100%+1rem)] rounded-xl px-2 py-1.5 text-left transition hover:bg-surface-2"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-sm">{item.label}</span>
        <span className="tnum shrink-0 text-sm font-semibold">
          {formatMoneyShort(item.total, currency)}
        </span>
      </div>

      {/* İnce çubuk: uzunluk büyüklüğü gösterir, uçları yuvarlatılmış */}
      <div className="basik mt-1.5 h-2.5 overflow-hidden rounded-full">
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${Math.max(item.share * 100, 2)}%` }}
        />
      </div>

      <p className="mt-1 text-[11px] text-muted">
        %{percent} · {item.count} {income ? 'gelir' : 'ödeme'}
        {item.paid > 0 && ` · ${formatMoneyShort(item.paid, currency)} ${income ? 'alındı' : 'ödendi'}`} · listeyi gör ›
      </p>
    </button>
  );
}
