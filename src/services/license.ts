/** Lisans durumu — yalnızca Windows sürümünde vardır (bkz. electron/license.ts). */
import { useCallback, useEffect, useState } from 'react';

export interface LicenseStatus {
  state: 'trial' | 'licensed' | 'expired';
  machine: string;
  expires: string | null;
  daysLeft: number | null;
  hadLicense: boolean;
}

type ActivateResult = { ok: true; status: LicenseStatus } | { ok: false; message: string };

interface LicenseBridge {
  status(): Promise<LicenseStatus>;
  activate(key: string): Promise<ActivateResult>;
}

function bridge(): LicenseBridge | undefined {
  return (window as unknown as { timeless?: { license?: LicenseBridge } }).timeless?.license;
}

export interface LicenseHandle {
  loading: boolean;
  /** Telefonda ve tarayıcıda null: orada lisans aranmaz. */
  status: LicenseStatus | null;
  /** Başarılıysa null, değilse gösterilecek hata. */
  activate: (key: string) => Promise<string | null>;
}

const NO_LICENSE: LicenseHandle = {
  loading: false,
  status: null,
  activate: () => Promise.resolve(null),
};

function useWindowsLicense(): LicenseHandle {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [loading, setLoading] = useState(() => !!bridge());

  useEffect(() => {
    const api = bridge();
    if (!api) return;
    const refresh = () =>
      void api
        .status()
        .then(setStatus)
        .finally(() => setLoading(false));
    refresh();
    // Program tepside günlerce açık kalabiliyor; pencere her açılışta yeniden bakar
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const activate = useCallback(async (key: string) => {
    const result = await bridge()?.activate(key);
    if (!result) return 'Lisans bu cihazda kullanılamıyor.';
    if (!result.ok) return result.message;
    setStatus(result.status);
    return null;
  }, []);

  return { loading, status, activate };
}

export const useLicense: () => LicenseHandle = __LICENSE__ ? useWindowsLicense : () => NO_LICENSE;
