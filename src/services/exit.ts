/**
 * Güvenli çıkış: program tamamen kapanır. Kasa anahtarı yalnızca bellekte
 * durduğu için onunla birlikte silinir; PIN varsa açılışta yeniden sorulur.
 */
import { registerPlugin } from '@capacitor/core';
import { desktop } from './desktop';
import { platformKind } from './platform';

const Exit = registerPlugin<{ exit(): Promise<void> }>('Exit');

/** Tarayıcıda sayfa kendini kapatamaz; orada düğme gösterilmez. */
export function canExit(): boolean {
  return platformKind() !== 'web';
}

export async function exitApp(): Promise<void> {
  if (platformKind() === 'android') await Exit.exit();
  else await desktop()?.quit();
}
