/** Lisans: süre bitince çıkan ekran, Ayarlar bölümü ve üstteki uyarı şeridi. */
import { useState } from 'react';
import * as D from '../domain/date';
import { exportBackup } from '../services/backup';
import type { LicenseHandle, LicenseStatus } from '../services/license';
import type { Repository } from '../services/repo';
import { Button, inputClass } from './components';

/** Lisansın bitmesine bu kadar gün kala uyarı şeridi çıkar. */
const WARN_DAYS = 7;

function LicenseForm({ license, status }: { license: LicenseHandle; status: LicenseStatus }) {
  const [key, setKey] = useState('');
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const error = await license.activate(key);
      setMessage(error ? { text: error, ok: false } : { text: 'Lisans etkinleştirildi.', ok: true });
      if (!error) setKey('');
    } catch {
      setMessage({ text: 'Anahtar denetlenemedi, yeniden dene.', ok: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="mb-1.5 text-xs font-medium text-ink-soft">Bu bilgisayarın kodu</p>
      <div className="mb-3.5 flex items-center gap-2">
        <code className="flex-1 select-all rounded-xl bg-surface-2 px-3 py-2.5 text-center text-base font-semibold tracking-wider">
          {status.machine}
        </code>
        <Button
          onClick={() =>
            void navigator.clipboard.writeText(status.machine).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? '✓ Kopyalandı' : 'Kopyala'}
        </Button>
      </div>

      <label className="mb-3 block">
        <span className="mb-1.5 block text-xs font-medium text-ink-soft">Lisans anahtarı</span>
        <textarea
          rows={3}
          value={key}
          spellCheck={false}
          placeholder="TL1-…"
          className={`${inputClass} resize-none break-all font-mono text-xs`}
          onChange={(e) => {
            setKey(e.target.value);
            setMessage(null);
          }}
        />
      </label>
      {message && (
        <p role="status" className={`mb-3 text-sm ${message.ok ? 'text-ok' : 'text-danger'}`}>
          {message.text}
        </p>
      )}
      <Button variant="primary" full disabled={busy || !key.trim()} onClick={() => void submit()}>
        Lisansı etkinleştir
      </Button>
    </>
  );
}

/** Deneme ya da lisans bitince ekranı kaplar. Yedek almak her zaman açıktır. */
export function LicenseScreen({
  license,
  status,
  repo,
}: {
  license: LicenseHandle;
  status: LicenseStatus;
  repo: Repository;
}) {
  const [note, setNote] = useState('');

  const backup = async () => {
    try {
      const summary = await exportBackup(repo);
      setNote(`Yedek indirildi — ${summary.payments} kayıt`);
    } catch {
      setNote('Yedek alınamadı');
    }
  };

  return (
    <div className="flex flex-1 overflow-y-auto px-6 py-8">
      <div className="m-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <p className="text-3xl">🔑</p>
          <h1 className="mt-2 text-lg font-semibold">
            {status.hadLicense ? 'Lisans süren doldu' : 'Deneme süren doldu'}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Devam etmek için aşağıdaki kodu programı aldığın kişiye gönder, sana verdiği anahtarı
            yapıştır. Kayıtların silinmedi, yerinde duruyor.
          </p>
        </div>
        <LicenseForm license={license} status={status} />
        <div className="mt-4 text-center">
          <Button variant="quiet" onClick={() => void backup()}>
            💾 Kayıtlarımın yedeğini al
          </Button>
          {note && <p className="mt-1 text-xs text-muted">{note}</p>}
        </div>
      </div>
    </div>
  );
}

function describe(status: LicenseStatus): string {
  if (status.state === 'trial') return `Deneme sürümü — ${status.daysLeft} gün kaldı.`;
  if (!status.expires) return 'Lisanslı — süresiz.';
  return `Lisanslı — son gün ${D.formatLongTR(status.expires, false)} (${status.daysLeft} gün kaldı).`;
}

export function LicenseSection({ license }: { license: LicenseHandle }) {
  if (!license.status) return null;
  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <h3 className="mb-1 font-semibold">Lisans</h3>
      <p className="mb-3 text-xs text-muted">{describe(license.status)}</p>
      <LicenseForm license={license} status={license.status} />
    </section>
  );
}

export function LicenseNotice({
  status,
  onOpen,
}: {
  status: LicenseStatus | null;
  onOpen: () => void;
}) {
  if (!status || status.daysLeft === null) return null;
  if (status.state === 'licensed' && status.daysLeft > WARN_DAYS) return null;
  return (
    <button onClick={onOpen} className="bg-warn-soft px-4 py-1.5 text-center text-xs text-warn">
      {status.state === 'trial' ? 'Deneme sürümü' : 'Lisansın bitiyor'} — {status.daysLeft} gün
      kaldı. Lisans girmek için tıkla.
    </button>
  );
}
