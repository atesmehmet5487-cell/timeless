/**
 * Android geri tuşu.
 *
 * Açık katmanlar (paneller, sekmeler) kendi geri işlevini yığına koyar; tuş
 * en üsttekini çalıştırır. Yığın boşsa uygulamadan çıkılır.
 */
import { useEffect, useRef } from 'react';
import { platformKind } from './platform';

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

/** Tuşu dinlemeye başlar; yalnızca Android'de etkilidir. */
export function listenBackButton(): () => void {
  if (platformKind() !== 'android') return () => undefined;
  let stopped = false;
  let remove: (() => void) | undefined;
  void import('@capacitor/app').then(async ({ App }) => {
    const handle = await App.addListener('backButton', () => {
      if (!goBack()) void App.exitApp();
    });
    remove = () => void handle.remove();
    if (stopped) remove();
  });
  return () => {
    stopped = true;
    remove?.();
  };
}
