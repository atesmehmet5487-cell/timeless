/**
 * Arka planda başlama ve "günün planı" saati — Electron'a bağlı olmayan kısım.
 */

const HIDDEN_FLAG = '--hidden';

export function isHiddenStart(argv: string[]): boolean {
  return argv.includes(HIDDEN_FLAG);
}

/**
 * Windows başlangıç kaydı. Taşınabilir sürüm kendini geçici klasöre açar;
 * kayıt oraya değil, kullanıcının tıkladığı dosyaya bakmalı.
 */
export function loginItem(
  env: Record<string, string | undefined>,
  execPath: string,
): { path: string; args: string[] } {
  return { path: env.PORTABLE_EXECUTABLE_FILE ?? execPath, args: [HIDDEN_FLAG] };
}

export interface PlanSettings {
  planPopupEnabled?: unknown;
  planPopupAt?: unknown;
}

/**
 * Günün planı günde bir kez gösterilir. Bilgisayar o saatte kapalıysa ilk
 * açılışta gösterilir. Kullanıcı saati değiştirirse geçmiş bir saat hemen
 * pencere açtırmaz, ileri bir saat aynı gün yeniden gösterir.
 */
export class PlanClock {
  private lastShown: string | null;
  private readonly save: (day: string | null) => void;
  private config: string | null = null;

  constructor(lastShown: string | null, save: (day: string | null) => void) {
    this.lastShown = lastShown;
    this.save = save;
  }

  /** Şimdi gösterilmeli mi? True dönünce o gün gösterilmiş sayılır. */
  due(settings: PlanSettings | null | undefined, now: Date): boolean {
    const enabled = settings?.planPopupEnabled === true;
    const at = typeof settings?.planPopupAt === 'string' ? settings.planPopupAt : '';
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const passed = at !== '' && at <= `${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const config = `${enabled}|${at}`;
    if (this.config !== null && this.config !== config) this.mark(passed ? today : null);
    this.config = config;

    if (!enabled || !passed || this.lastShown === today) return false;
    this.mark(today);
    return true;
  }

  private mark(day: string | null): void {
    if (this.lastShown === day) return;
    this.lastShown = day;
    this.save(day);
  }
}
