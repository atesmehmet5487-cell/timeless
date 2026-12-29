/**
 * Belge modeli: PDF ve Excel'in ortak dili.
 *
 * Hem günlük ödeme planı hem gider tablosu bu yapıya çevrilir; iki çıktı
 * biçimi de yalnızca bunu tanır. Böylece yeni bir tablo eklemek için
 * PDF/Excel kodlarına dokunmak gerekmiyor ve ikisi asla birbirinden ayrı
 * düşmüyor.
 */
import * as D from './date';
import { formatMoney } from './money';
import type { ReportData } from './report';
import type { EntryKind } from './category';
import type { CashflowStats, CategoryStat, PeriodStats } from './stats';
import type { Currency } from './types';

export type CellAlign = 'left' | 'center' | 'right';
/** Satır rengi: ödenmiş yeşil, gecikmiş kırmızı, diğerleri siyah. */
export type CellTone = 'normal' | 'paid' | 'overdue' | 'muted';

export interface DocCell {
  text: string;
  align?: CellAlign;
  bold?: boolean;
  tone?: CellTone;
  /** Doluysa Excel'e metin değil sayı yazılır (toplanabilsin diye). */
  number?: number;
  currency?: Currency;
  /** Yüzde hücresi — Excel'de 0-1 arası değer + % biçimi. */
  percent?: number;
}

export interface DocColumn {
  label: string;
  align: CellAlign;
  /** PDF sütun genişliği (punto); '*' kalan alanı kaplar. */
  width: number | '*';
  /** Excel sütun genişliği (karakter). */
  excelWidth: number;
}

/** Aynı belgede alt alta duran tablolardan biri. */
export interface DocSection {
  /** Tablonun üstündeki şerit; tek tablolu belgede boştur. */
  title?: string;
  columns: DocColumn[];
  rows: DocCell[][];
  /** Tablonun altındaki vurgulu toplam satırları. */
  totals: { label: string; value: string; number?: number; currency?: Currency }[];
  /** Boş tabloda gösterilecek not. */
  emptyNote?: string;
}

export interface DocTable extends DocSection {
  /** Yeşil şeritteki tek satırlık başlık. */
  heading: string;
  /** Dosya adında kullanılan kök: "odeme-plani-2026-09-15". */
  fileStem: string;
  footer: string;
  /** İlk tablonun altına eklenenler; sütun sayıları ilk tabloyla aynıdır. */
  more?: DocSection[];
}

function money(value: number, currency: Currency): DocCell {
  return { text: formatMoney(value, currency), align: 'right', number: value, currency };
}

/* ------------------------------------------------------------------ */
/* Gelir ve ödeme planı                                                */
/* ------------------------------------------------------------------ */

/** Planın bir tablosunda değişen sözcükler. */
const PLAN_WORDS = {
  income: { title: 'GELİRLER', name: 'GELİR', all: 'GELİR TOPLAMI', total: 'ALINACAK TOPLAM' },
  expense: { title: 'ÖDEMELER', name: 'ÖDEME', all: 'ÖDEME TOPLAMI', total: 'ÖDENECEK TOPLAM' },
} as const;

function planSection(report: ReportData, kind: EntryKind, hasNote: boolean): DocSection {
  const words = PLAN_WORDS[kind];
  const columns: DocColumn[] = [
    { label: 'NO', align: 'center', width: 26, excelWidth: 6 },
    { label: 'TARİH', align: 'center', width: 62, excelWidth: 13 },
    { label: words.name, align: 'left', width: '*', excelWidth: 38 },
    { label: 'KATEGORİ', align: 'center', width: 78, excelWidth: 14 },
    report.hasIban
      ? { label: 'IBAN', align: 'center' as const, width: 148, excelWidth: 30 }
      : { label: 'TEKRAR', align: 'center' as const, width: 96, excelWidth: 20 },
    // Not sütunu yalnızca en az bir kayıtta not varsa; ödeme adıyla alanı paylaşır
    ...(hasNote
      ? [{ label: 'NOT', align: 'left' as const, width: '*' as const, excelWidth: 34 }]
      : []),
    { label: 'TUTAR', align: 'right', width: 88, excelWidth: 16 },
    { label: 'DURUM', align: 'center', width: 84, excelWidth: 18 },
  ];

  const rows = report.rows.map((row): DocCell[] => {
    const tone: CellTone = row.paid ? 'paid' : row.overdue ? 'overdue' : 'normal';
    return [
      { text: String(row.no), number: row.no, align: 'center', tone },
      { text: row.dateText, align: 'center', tone },
      { text: row.title, align: 'left', tone, bold: !row.paid },
      { text: row.category, align: 'center', tone },
      {
        text: report.hasIban ? (row.iban ?? '—') : row.recurrence,
        align: 'center',
        tone,
      },
      ...(hasNote ? [{ text: row.note ?? '', align: 'left' as const, tone }] : []),
      row.amount === null
        ? { text: '—', align: 'right', tone }
        : { ...money(row.amount, row.currency), tone, bold: !row.paid },
      { text: row.status, align: 'center', tone, bold: true },
    ];
  });

  const totals = (Object.entries(report.totals) as [Currency, number][])
    .filter(([, value]) => value > 0)
    .map(([currency, value]) => ({
      label: words.total,
      value: formatMoney(value, currency),
      number: value,
      currency,
    }));

  // Alınan/ödenen satır varsa kalan tutar listenin toplamı değildir; ikisi de yazılır
  const sums = new Map<Currency, number>();
  if (report.rows.some((row) => row.paid)) {
    for (const { amount, currency } of report.rows) {
      if (amount) sums.set(currency, (sums.get(currency) ?? 0) + amount);
    }
  }
  const all = [...sums].map(([currency, number]) => ({
    label: words.all,
    value: formatMoney(number, currency),
    number,
    currency,
  }));

  return {
    title: words.title,
    columns,
    rows,
    totals: [...all, ...(totals.length > 0 ? totals : [{ label: words.total, value: '—' }])],
  };
}

/** Gelirler ve ödemeler ayrı tablolarda, ayrı toplamlarla; boş olan yazılmaz. */
export function planToDoc(expense: ReportData, income?: ReportData): DocTable {
  const hasNote = expense.hasNote || !!income?.hasNote;
  const sections: DocSection[] = [];
  if (income && income.rows.length > 0) sections.push(planSection(income, 'income', hasNote));
  if (expense.rows.length > 0) sections.push(planSection(expense, 'expense', hasNote));
  const [first, ...more] = sections;

  return {
    heading: expense.heading,
    fileStem: `gelir-odeme-plani-${expense.date}`,
    ...(first ?? {
      ...planSection(expense, 'expense', false),
      title: undefined,
      totals: [],
      emptyNote: 'Bu döneme ait gelir ya da ödeme yok.',
    }),
    more,
    footer: expense.footer,
  };
}

/* ------------------------------------------------------------------ */
/* Şifre listesi                                                       */
/* ------------------------------------------------------------------ */

/** Kasadaki kayıtların dökümü; şifreler belgede açık yazılır. */
export function secretsToDoc(
  secrets: { title: string; username: string; password: string; note: string }[],
  owner: string | undefined,
  todayISO: string,
): DocTable {
  const name = owner?.trim().toLocaleUpperCase('tr');
  return {
    heading: name ? `${name} · ŞİFRE LİSTESİ` : 'ŞİFRE LİSTESİ',
    fileStem: `sifre-listesi-${todayISO}`,
    columns: [
      { label: 'NO', align: 'center', width: 26, excelWidth: 6 },
      { label: 'BAŞLIK', align: 'left', width: '*', excelWidth: 28 },
      { label: 'KULLANICI ADI', align: 'left', width: 180, excelWidth: 32 },
      { label: 'ŞİFRE', align: 'left', width: 200, excelWidth: 36 },
      { label: 'NOT', align: 'left', width: '*', excelWidth: 36 },
    ],
    rows: secrets.map((secret, index): DocCell[] => [
      { text: String(index + 1), number: index + 1, align: 'center' },
      { text: secret.title, bold: true },
      { text: secret.username },
      { text: secret.password },
      { text: secret.note },
    ]),
    totals: [],
    footer: `${D.formatShortTR(todayISO)} tarihinde Timeless ile hazırlandı · gizli belge`,
    emptyNote: 'Kasada kayıt yok.',
  };
}

/* ------------------------------------------------------------------ */
/* Gider tablosu                                                       */
/* ------------------------------------------------------------------ */

/** "MEHMET ATEŞ · EYLÜL 2026 GİDER TABLOSU" */
export function statsHeading(
  stats: { label: string },
  owner?: string,
  table = 'GİDER TABLOSU',
): string {
  const base = `${stats.label} ${table}`.toLocaleUpperCase('tr');
  const name = owner?.trim();
  return name ? `${name.toLocaleUpperCase('tr')} · ${base}` : base;
}

/** Gelir ve gider tablolarında değişen sözcükler. */
const WORDS = {
  expense: {
    table: 'GİDER TABLOSU',
    file: 'gider-tablosu',
    count: 'ÖDEME SAYISI',
    done: 'ÖDENEN',
    left: 'KALAN',
    empty: 'Bu dönemde ödeme yok.',
  },
  income: {
    table: 'GELİR TABLOSU',
    file: 'gelir-tablosu',
    count: 'GELİR SAYISI',
    done: 'ALINAN',
    left: 'BEKLENEN',
    empty: 'Bu dönemde gelir yok.',
  },
} as const;

export function statsToDoc(
  stats: PeriodStats,
  owner: string | undefined,
  todayISO: string,
  kind: EntryKind = 'expense',
): DocTable {
  const words = WORDS[kind];
  const columns: DocColumn[] = [
    { label: 'KATEGORİ', align: 'left', width: '*', excelWidth: 28 },
    { label: words.count, align: 'center', width: 86, excelWidth: 15 },
    { label: 'TOPLAM', align: 'right', width: 96, excelWidth: 17 },
    { label: words.done, align: 'right', width: 96, excelWidth: 17 },
    { label: words.left, align: 'right', width: 96, excelWidth: 17 },
    { label: 'PAY', align: 'center', width: 62, excelWidth: 10 },
  ];

  const rows = stats.byCategory.map((item): DocCell[] => [
    { text: item.label, align: 'left', bold: true },
    { text: String(item.count), align: 'center', number: item.count },
    { ...money(item.total, stats.currency), bold: true },
    { ...money(item.paid, stats.currency), tone: item.paid > 0 ? 'paid' : 'muted' },
    { ...money(item.pending, stats.currency), tone: item.pending > 0 ? 'normal' : 'muted' },
    {
      text: `%${Math.round(item.share * 100)}`,
      align: 'center',
      percent: item.share,
    },
  ]);

  const totals = [
    {
      label: 'DÖNEM TOPLAMI',
      value: formatMoney(stats.total, stats.currency),
      number: stats.total,
      currency: stats.currency,
    },
    {
      label: words.done,
      value: formatMoney(stats.paid, stats.currency),
      number: stats.paid,
      currency: stats.currency,
    },
    {
      label: words.left,
      value: formatMoney(stats.pending, stats.currency),
      number: stats.pending,
      currency: stats.currency,
    },
  ];

  if (stats.overdue > 0) {
    totals.push({
      label: 'GECİKMİŞ',
      value: formatMoney(stats.overdue, stats.currency),
      number: stats.overdue,
      currency: stats.currency,
    });
  }

  return {
    heading: statsHeading(stats, owner, words.table),
    fileStem: `${words.file}-${stats.from}_${stats.to}`,
    columns,
    rows,
    totals,
    footer: `${D.formatShortTR(todayISO)} tarihinde Timeless ile hazırlandı · ${stats.from} – ${stats.to}`,
    emptyNote: words.empty,
  };
}

/* ------------------------------------------------------------------ */
/* Gelir-gider özeti                                                   */
/* ------------------------------------------------------------------ */

export function cashflowToDoc(
  stats: CashflowStats,
  owner: string | undefined,
  todayISO: string,
): DocTable {
  const { income, expense, currency } = stats;
  const columns: DocColumn[] = [
    { label: 'TÜR', align: 'center', width: 52, excelWidth: 10 },
    { label: 'KATEGORİ', align: 'left', width: '*', excelWidth: 28 },
    { label: 'ADET', align: 'center', width: 42, excelWidth: 8 },
    { label: 'TOPLAM', align: 'right', width: 96, excelWidth: 18 },
    { label: 'GERÇEKLEŞEN', align: 'right', width: 96, excelWidth: 34 },
    { label: 'BEKLEYEN', align: 'right', width: 96, excelWidth: 18 },
  ];

  const rows = (type: string, list: CategoryStat[]) =>
    list.map((item): DocCell[] => [
      { text: type, align: 'center' },
      { text: item.label, align: 'left', bold: true },
      { text: String(item.count), align: 'center', number: item.count },
      { ...money(item.total, currency), bold: true },
      { ...money(item.paid, currency), tone: item.paid > 0 ? 'paid' : 'muted' },
      { ...money(item.pending, currency), tone: item.pending > 0 ? 'normal' : 'muted' },
    ]);

  const total = (label: string, number: number, unit = currency) => ({
    label,
    value: formatMoney(number, unit),
    number,
    currency: unit,
  });

  return {
    heading: statsHeading(stats, owner, 'GELİR GİDER ÖZETİ'),
    fileStem: `gelir-gider-${stats.from}_${stats.to}`,
    columns,
    rows: [...rows('Gelir', income.byCategory), ...rows('Gider', expense.byCategory)],
    totals: [
      total('ALINAN GELİR', income.paid),
      total('ÖDENEN GİDER', expense.paid),
      total('NET (GERÇEKLEŞEN)', stats.netActual),
      total('BEKLENEN GELİR', income.pending),
      total('KALAN GİDER', expense.pending),
      total('NET (BEKLENENLER DAHİL)', stats.netExpected),
      // Başka para birimleri net hesabına girmez ama belgede kaybolmaz
      ...income.otherCurrencies.map((o) => total(`DİĞER GELİR (${o.currency})`, o.total, o.currency)),
      ...expense.otherCurrencies.map((o) => total(`DİĞER GİDER (${o.currency})`, o.total, o.currency)),
    ],
    footer: `${D.formatShortTR(todayISO)} tarihinde Timeless ile hazırlandı · ${stats.from} – ${stats.to}`,
    emptyNote: 'Bu dönemde gelir ya da ödeme yok.',
  };
}
