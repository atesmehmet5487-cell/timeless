/**
 * Son işlemi geri alma.
 *
 * Her işlemden önceki hâl saklanır; geri alınca aynen yerine yazılır. İşlemden
 * sonra kayıt başka bir yerden (öbür cihaz, yedek yükleme) değiştiyse yazılmaz:
 * eski kopya, sonradan yapılan işi ezmesin.
 */
import type { ISODate, Override, Payment } from './types';

/** Bellekte tutulan en çok işlem sayısı. */
export const MAX_UNDO = 20;

export type UndoEntry =
  | {
      kind: 'override';
      label: string;
      paymentId: string;
      originalDate: ISODate;
      before: Override | undefined;
      /** İşlemden hemen sonraki hâlin damgası; işaret kalktıysa undefined. */
      after: string | undefined;
      /** Satırı bugünün listesinden kalktı mı (gecikmeli kayıt ödendi)? */
      gone?: boolean;
    }
  | {
      kind: 'payment';
      label: string;
      paymentId: string;
      /** Kayıt gelir listesindeyse true. */
      income?: boolean;
      before: Payment;
      after: string;
      /** Kaydın satırı ekrandan kalktı mı (silme, arşivleme)? */
      gone: boolean;
    };

/** Geri almanın depodan istediği işlevler. */
export interface UndoRepository {
  getPayment(id: string): Promise<Payment | undefined>;
  savePayment(payment: Payment): Promise<void>;
  getIncome(id: string): Promise<Payment | undefined>;
  saveIncome(income: Payment): Promise<void>;
  listOverrides(): Promise<Override[]>;
  saveOverride(override: Override): Promise<void>;
  deleteOverride(id: string): Promise<void>;
}

export function pushUndo(stack: UndoEntry[], entry: UndoEntry): UndoEntry[] {
  return [...stack, entry].slice(-MAX_UNDO);
}

/** Bir satıra ait en son işlem. Tarih verilmezse yalnızca kaydın kendisine bakar. */
export function lastUndoFor(
  stack: UndoEntry[],
  paymentId: string,
  originalDate?: ISODate,
): UndoEntry | undefined {
  return stack.findLast(
    (e) =>
      e.paymentId === paymentId &&
      (e.kind === 'payment' || (originalDate !== undefined && e.originalDate === originalDate)),
  );
}

export function paymentStamp(payment: Payment): string {
  return [payment.updatedAt, payment.deletedAt ?? '', payment.archivedAt ?? ''].join('|');
}

/** Bulutta müdahalenin kimliği değişebildiği için seri + günle aranır. */
export async function findOverride(
  repo: Pick<UndoRepository, 'listOverrides'>,
  paymentId: string,
  originalDate: ISODate,
): Promise<Override | undefined> {
  return (await repo.listOverrides()).find(
    (o) => o.paymentId === paymentId && o.originalDate === originalDate,
  );
}

/** Geri alır; kayıt bu arada değiştiyse dokunmadan false döner. */
export async function applyUndo(repo: UndoRepository, entry: UndoEntry): Promise<boolean> {
  if (entry.kind === 'payment') {
    const current = await (entry.income
      ? repo.getIncome(entry.paymentId)
      : repo.getPayment(entry.paymentId));
    if (!current || paymentStamp(current) !== entry.after) return false;
    // Sıra numarası işlemden sonra verilmiş olabilir; o korunur
    const restored = { ...entry.before, no: current.no ?? entry.before.no };
    await (entry.income ? repo.saveIncome(restored) : repo.savePayment(restored));
    return true;
  }
  const current = await findOverride(repo, entry.paymentId, entry.originalDate);
  if (current?.updatedAt !== entry.after) return false;
  if (entry.before) await repo.saveOverride(entry.before);
  else if (current) await repo.deleteOverride(current.id);
  return true;
}
