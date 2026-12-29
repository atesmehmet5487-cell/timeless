/** Windows kabuğunun pencere ve başlangıç işlevleri (bkz. electron/main.ts). */

interface DesktopBridge {
  /** Ekran hazır; günün planı ancak bundan sonra istenir. */
  ready(): Promise<boolean>;
  /** Pencereyi öne getirir. */
  show(): Promise<boolean>;
  /** Programı tamamen kapatır (çarpı yalnızca gizler). */
  quit(): Promise<void>;
  getAutoStart(): Promise<boolean>;
  setAutoStart(enabled: boolean): Promise<boolean>;
  /** Pencere gizlenmek üzere. */
  onHide(run: () => void): () => void;
  /** Günün planı: saati geldi (auto) ya da menüden istendi. */
  onPlan(run: (auto: boolean) => void): () => void;
}

/** Kaydet ve gönder sonucu: vazgeçildi, yazılamadı, kaydedildi ama kopyalanamadı, hazır. */
export interface SaveAndSendResult {
  status: 'cancelled' | 'not-saved' | 'not-copied' | 'ready';
  /** Kaydedilen dosyanın adı. */
  name?: string;
}

interface ShareBridge {
  /** Yer sorup kaydeder, dosyayı panoya kopyalar, WhatsApp'ı açar (bkz. electron/main.ts). */
  saveAndSend(name: string, data: Uint8Array, phone: string | null): Promise<SaveAndSendResult>;
}

/** Telefonda ve tarayıcıda null. */
export function shareBridge(): ShareBridge | null {
  return (window as unknown as { timeless?: { share?: ShareBridge } }).timeless?.share ?? null;
}

/** Telefonda ve tarayıcıda null. */
export function desktop(): DesktopBridge | null {
  return (
    (window as unknown as { timeless?: { desktop?: DesktopBridge } }).timeless?.desktop ?? null
  );
}
