/** Güvenli çıkış onayı. */
import { useState } from 'react';
import { exitApp } from '../services/exit';
import { platformKind } from '../services/platform';
import { Button, Sheet } from './components';

export function ExitSheet({
  hasPin,
  onClose,
  onResult,
}: {
  hasPin: boolean;
  onClose: () => void;
  onResult: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open title="Güvenli çıkış" onClose={onClose}>
      <p className="mb-2 text-sm text-ink-soft">
        Şifre kasan kilitlenir ve uygulama tamamen kapanır.{' '}
        {hasPin
          ? 'Yeniden açınca PIN sorulur.'
          : 'PIN kurmadığın için yeniden açan kişi listelerini görebilir; Ayarlar’dan PIN kurabilirsin.'}
      </p>
      {platformKind() === 'electron' && (
        <p className="mb-2 text-sm text-warn">
          Program kapalıyken hatırlatma gelmez. Yalnızca pencereyi gizlemek için sağ üstteki
          çarpıyı kullan.
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <Button size="lg" full onClick={onClose}>
          Vazgeç
        </Button>
        <Button
          variant="danger"
          size="lg"
          full
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await exitApp();
            } catch {
              setBusy(false);
              onResult('Çıkılamadı, yeniden dene.');
            }
          }}
        >
          Çık
        </Button>
      </div>
    </Sheet>
  );
}
