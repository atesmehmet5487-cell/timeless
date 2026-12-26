/** Windows kabuğunun pencere ve başlangıç işlevleri (bkz. electron/main.ts). */

interface DesktopBridge {
  /** Ekran hazır; günün planı ancak bundan sonra istenir. */
  ready(): Promise<boolean>;
  /** Pencereyi öne getirir. */
  show(): Promise<boolean>;
  getAutoStart(): Promise<boolean>;
  setAutoStart(enabled: boolean): Promise<boolean>;
  /** Pencere gizlenmek üzere. */
  onHide(run: () => void): () => void;
  /** Günün planı: saati geldi (auto) ya da menüden istendi. */
  onPlan(run: (auto: boolean) => void): () => void;
}

interface ShareBridge {
  /** Dosyayı panoya kopyalar ve WhatsApp'ı açar (bkz. electron/share.ts). */
  whatsapp(name: string, data: Uint8Array, phone: string | null): Promise<boolean>;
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
