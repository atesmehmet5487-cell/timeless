/**
 * Kayıtlara otomatik sıra numarası.
 *
 * Numara kayda bir kez verilir ve değişmez. Numarasız eski kayıtlar giriş
 * zamanına göre numaralanır. İki cihaz çevrimdışıyken aynı numarayı vermişse
 * önce girilen numarasını korur, öbürü sona alınır. Sonuç yalnızca veriye
 * bağlı olduğu için her cihaz aynı numaraları hesaplar.
 */
import type { Payment } from './types';

export interface NumberChange {
  id: string;
  no: number;
}

function byEntry(a: Payment, b: Payment): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/** Çöp ve arşiv dahil en büyük numaranın bir fazlası. */
export function nextNumber(payments: Payment[]): number {
  return payments.reduce((max, p) => Math.max(max, p.no ?? 0), 0) + 1;
}

/** Numarası eksik ya da çakışan kayıtlar için yazılması gereken numaralar. */
export function missingNumbers(payments: Payment[]): NumberChange[] {
  const taken = new Set<number>();
  const changes: NumberChange[] = [];
  let next = nextNumber(payments);
  for (const p of [...payments].sort(byEntry)) {
    if (p.no !== undefined && !taken.has(p.no)) taken.add(p.no);
    else changes.push({ id: p.id, no: next++ });
  }
  return changes;
}

/** Numaraları uygular ve listeyi sıra numarasına göre dizer. */
export function withNumbers(payments: Payment[], changes: NumberChange[]): Payment[] {
  const map = new Map(changes.map((c) => [c.id, c.no]));
  return payments
    .map((p) => (map.has(p.id) ? { ...p, no: map.get(p.id) } : p))
    .sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
}
