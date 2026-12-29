/**
 * Android geri tuşu.
 *
 * Açık katmanlar (paneller, sekmeler) kendi geri işlevini yığına koyar; tuş
 * en üsttekini çalıştırır. Yığın boşsa uygulamadan çıkılır (bkz. MainActivity.java).
 */
import { useEffect, useRef } from 'react';

const stack: { run: () => void }[] = [];

/** En üstteki katmanı kapatır; kapatacak bir şey yoksa false döner. */
export function goBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.run();
  return true;
}

export function pushBack(run: () => void): () => void {
  const item = { run };
  stack.push(item);
  return () => {
    const index = stack.indexOf(item);
    if (index !== -1) stack.splice(index, 1);
  };
}

/** `active` iken geri tuşu `onBack` işlevini çağırır. */
export function useBack(active: boolean, onBack: () => void): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => (active ? pushBack(() => latest.current()) : undefined), [active]);
}

/**
 * Android kabuğu geri tuşunda bu işlevi çağırır; false dönerse ya da işlev hiç
 * yoksa uygulamayı kapatır.
 */
export function listenBackButton(): () => void {
  const target = window as unknown as { timelessBack?: () => boolean };
  target.timelessBack = goBack;
  return () => {
    delete target.timelessBack;
  };
}
