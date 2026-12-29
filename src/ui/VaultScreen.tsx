/**
 * Şifre kasası ekranı: e-Devlet, banka gibi gizli şifreler.
 *
 * Kasa anahtarı yalnızca bu bileşenin belleğinde durur; başka sekmeye geçince
 * ya da bir süre dokunulmayınca kasa kendiliğinden kilitlenir.
 */
import { useEffect, useState } from 'react';
import {
  changeVaultPassword,
  createVault,
  exportVaultKey,
  openSecret,
  openVault,
  recoverVault,
  sealSecret,
  vaultTombstone,
  type VaultMeta,
  type VaultSecret,
} from '../services/vault';
import {
  DEFAULT_GENERATOR,
  generatePassword,
  isValidVaultPassword,
  passwordRules,
  passwordStrength,
  VAULT_PASSWORD_LENGTH,
  type GeneratorOptions,
} from '../services/password';
import { secretsToDoc } from '../domain/doc';
import { saveDocument, type DocumentKind } from '../services/share';
import type { Store } from '../store';
import { Button, EmptyState, Field, inputClass, Sheet } from './components';

const IDLE_MS = 3 * 60_000;

type Item = VaultSecret & { id: string };
type Toast = (message: string, ms?: number) => void;

const EMPTY: VaultSecret = { title: '', username: '', password: '', note: '' };

function errorText(error: unknown): string {
  // Firestore işlemi internet yokken "unavailable" döner
  if ((error as { code?: string }).code === 'unavailable') {
    return 'Bu işlem için internet bağlantısı gerekiyor.';
  }
  return error instanceof Error ? error.message : 'İşlem yapılamadı.';
}

/** Firebase kodu yalnızca kurtarma kullanılınca yüklenir. */
const loadRecovery = () => import('../services/recovery');

/** Mail ile kurtarma için açık bulut hesabı; yoksa null. */
function cloudUser(store: Store) {
  return store.mode === 'cloud' ? store.session : null;
}

/** Bu kasa, açık olan hesabın mailiyle kurtarılabilir mi? */
function isRecoverable(store: Store, meta: VaultMeta): boolean {
  const user = cloudUser(store);
  return !!user && meta.recoveryUid === user.uid;
}

/** Kurtarmayı açar; kasa şifresi yanlışsa false döner. */
async function enableRecovery(store: Store, meta: VaultMeta, password: string): Promise<boolean> {
  const user = cloudUser(store);
  if (!user) throw new Error('Önce Ayarlar’dan bulut hesabına gir.');
  const exported = await exportVaultKey(meta, password);
  if (!exported) return false;
  await (await loadRecovery()).saveRecoveryKey(meta.id, exported);
  await store.repo.vault.saveMeta({
    ...meta,
    recoveryUid: user.uid,
    updatedAt: new Date().toISOString(),
  });
  return true;
}

export function VaultScreen({ store, onToast }: { store: Store; onToast: Toast }) {
  const { meta } = store.vault;
  const [open, setOpen] = useState<{
    vaultId: string;
    key: CryptoKey;
    /** Kasa eski kuralla kurulmuş, şifresi zayıf. Şifrenin kendisi tutulmaz. */
    weak: boolean;
  } | null>(null);
  // Kasa başka cihazda sıfırlandıysa eldeki anahtar artık geçersizdir
  const key = open && open.vaultId === meta?.id ? open.key : null;

  useEffect(() => {
    if (!open) return;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const check = () => {
      if (Date.now() - last > IDLE_MS) setOpen(null);
    };
    const timer = setInterval(check, 5_000);
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    // Telefon arka plandayken zamanlayıcı durur; dönüşte hemen bakılır
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      document.removeEventListener('visibilitychange', check);
    };
  }, [open]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {store.vaultConflict && (
        <p className="rounded-xl bg-warn-soft p-3 text-xs text-ink-soft">
          Bu cihazda, bulut hesabındakinden ayrı bir kasa daha var. Ona ulaşmak için Ayarlar’dan
          bulut hesabından çık; o kasa kendi şifresiyle açılır.
        </p>
      )}
      {!meta ? (
        <CreateVault
          store={store}
          onCreated={(vaultId, created, message) => {
            setOpen({ vaultId, key: created, weak: false });
            onToast(message, 6000);
          }}
        />
      ) : !key ? (
        <Unlock
          store={store}
          meta={meta}
          onToast={onToast}
          onOpen={(opened, weak) => setOpen({ vaultId: meta.id, key: opened, weak })}
        />
      ) : (
        <VaultList
          store={store}
          meta={meta}
          vaultKey={key}
          weak={!!open?.weak}
          onChanged={() => setOpen((o) => o && { ...o, weak: false })}
          onLock={() => setOpen(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function PasswordInput({
  value,
  onChange,
  autoFocus,
  isNew,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  isNew?: boolean;
}) {
  return (
    <input
      type="password"
      className={inputClass}
      value={value}
      // Açarken sınır yok: önceden kurulan uzun şifreler de girilebilmeli
      maxLength={isNew ? VAULT_PASSWORD_LENGTH : undefined}
      autoFocus={autoFocus}
      autoComplete={isNew ? 'new-password' : 'off'}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Yeni şifre + tekrarı; sorun varsa metnini, yoksa null döner. */
function newPasswordProblem(password: string, again: string): string | null {
  if (!isValidVaultPassword(password)) return 'Şifre listedeki kuralların hepsine uymalı.';
  return password === again ? null : 'İki şifre birbirini tutmuyor.';
}

/** Kurallar yazdıkça tek tek yeşile döner. */
function RuleList({ password }: { password: string }) {
  return (
    <ul className="mb-3.5 space-y-1 text-xs">
      {passwordRules(password).map((rule) => (
        <li key={rule.label} className={rule.ok ? 'text-ok' : 'text-muted'}>
          {rule.ok ? '✓' : '○'} {rule.label}
        </li>
      ))}
    </ul>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? <p className="mb-3 text-sm text-danger">{text}</p> : null;
}

function CreateVault({
  store,
  onCreated,
}: {
  store: Store;
  onCreated: (vaultId: string, key: CryptoKey, message: string) => void;
}) {
  const user = cloudUser(store);
  const [recovery, setRecovery] = useState(true);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const problem = newPasswordProblem(password, again);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const { meta, key } = await createVault(password);
      await store.repo.vault.saveMeta(meta);
      let message = 'Kasa kuruldu';
      if (user && recovery) {
        // Kasa kuruldu bile; kurtarma açılamazsa sonra yeniden denenebilir
        try {
          await enableRecovery(store, meta, password);
        } catch (e) {
          message = `Kasa kuruldu ama mail ile kurtarma açılamadı: ${errorText(e)}`;
        }
      }
      await store.reload();
      onCreated(meta.id, key, message);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <form
      className="rounded-card border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="mb-1 font-semibold">🔐 Şifre kasası kur</h2>
      <p className="mb-4 text-xs text-muted">
        e-Devlet, banka, e-posta gibi şifrelerini burada saklayabilirsin. Kasanın şifresi
        uygulamanın PIN’inden ayrıdır; kayıtlar bu şifreyle şifrelenir.
      </p>
      <Field label="Kasa şifresi">
        <PasswordInput value={password} onChange={setPassword} isNew />
      </Field>
      <RuleList password={password} />
      <Field label="Kasa şifresi (tekrar)">
        <PasswordInput value={again} onChange={setAgain} isNew />
      </Field>
      {user && (
        <label className="mb-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={recovery}
            onChange={(e) => setRecovery(e.target.checked)}
          />
          <span>
            Unutursam mailimle kurtarabileyim
            <span className="block text-xs break-all text-muted">{user.email}</span>
          </span>
        </label>
      )}
      <p className="mb-3 text-xs text-warn">
        {user && recovery
          ? 'Kasanın yedek anahtarı bulut hesabında durur; hesabına ya da mailine giren kasayı da açabilir.'
          : 'Bu şifreyi unutma: hiçbir yerde saklanmaz, unutulursa kayıtlar geri getirilemez.'}
        {!user && store.cloudConfigured &&
          ' Mail ile kurtarma istersen önce Ayarlar’dan bulut hesabı aç.'}
      </p>
      <ErrorLine text={error} />
      <Button type="submit" variant="primary" full disabled={busy}>
        {busy ? 'Kuruluyor…' : 'Kasayı kur'}
      </Button>
    </form>
  );
}

function Unlock({
  store,
  meta,
  onOpen,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  onOpen: (key: CryptoKey, weak: boolean) => void;
  onToast: Toast;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState<'recover' | 'reset' | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const key = await openVault(meta, password);
      if (key) {
        onOpen(key, !isValidVaultPassword(password) && passwordStrength(password) === 'zayıf');
        return;
      }
      setError('Kasa şifresi yanlış.');
      setPassword('');
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };

  return (
    <>
    <form
      className="rounded-card border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="mb-4 font-semibold">🔒 Kasa kilitli</h2>
      <Field label="Kasa şifresi">
        <PasswordInput value={password} onChange={setPassword} autoFocus />
      </Field>
      <ErrorLine text={error} />
      <Button type="submit" variant="primary" full disabled={busy || !password}>
        {busy ? 'Açılıyor…' : 'Kasayı aç'}
      </Button>
      <div className="mt-3 text-center">
        <Button
          size="sm"
          variant="quiet"
          onClick={() => setForgot(isRecoverable(store, meta) ? 'recover' : 'reset')}
        >
          Şifremi unuttum
        </Button>
      </div>
    </form>
    {forgot === 'recover' && (
      <RecoverSheet
        store={store}
        meta={meta}
        onOpen={(key) => onOpen(key, false)}
        onReset={() => setForgot('reset')}
        onClose={() => setForgot(null)}
        onToast={onToast}
      />
    )}
    {forgot === 'reset' && (
      <ResetSheet store={store} meta={meta} onClose={() => setForgot(null)} onToast={onToast} />
    )}
    </>
  );
}

/** Hesaba yenileme maili yollar, yeni hesap şifresiyle kasaya yeni şifre verir. */
function RecoverSheet({
  store,
  meta,
  onOpen,
  onReset,
  onClose,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  onOpen: (key: CryptoKey) => void;
  onReset: () => void;
  onClose: () => void;
  onToast: Toast;
}) {
  const [sent, setSent] = useState(false);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const email = store.session?.email ?? '';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };

  const send = () =>
    run(async () => {
      await (await loadRecovery()).sendResetMail();
      setSent(true);
    });

  const recover = () =>
    run(async () => {
      const problem = newPasswordProblem(password, again);
      if (problem) throw new Error(problem);
      const exported = await (await loadRecovery()).readRecoveryKey(meta.id, account);
      const recovered = await recoverVault(meta, exported, password);
      await store.repo.vault.saveMeta(recovered.meta);
      await store.reload();
      onToast('Kasa şifresi yenilendi, kayıtların duruyor');
      onOpen(recovered.key);
    });

  return (
    <Sheet open title="Kasa şifremi unuttum" onClose={onClose}>
      <p className="mb-1 text-sm font-semibold">1. Mail iste</p>
      <p className="mb-3 text-sm text-ink-soft">
        <b className="break-all">{email}</b> adresine bir bağlantı gelir. Ona dokunup bulut hesabın
        için yeni bir şifre belirle, sonra buraya dön. Mail gelmezse spam klasörüne bak.
      </p>
      <Button variant={sent ? 'ghost' : 'primary'} full disabled={busy} onClick={() => void send()}>
        {sent ? '✓ Mail yollandı — yeniden yolla' : '✉ Mail yolla'}
      </Button>
      <form
        className="mt-5 border-t border-line pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void recover();
        }}
      >
        <p className="mb-3 text-sm font-semibold">2. Yeni kasa şifresi belirle</p>
        <Field label="Bulut hesabının (yeni) şifresi">
          <PasswordInput value={account} onChange={setAccount} />
        </Field>
        <Field label="Yeni kasa şifresi">
          <PasswordInput value={password} onChange={setPassword} isNew />
        </Field>
        <RuleList password={password} />
        <Field label="Yeni kasa şifresi (tekrar)">
          <PasswordInput value={again} onChange={setAgain} isNew />
        </Field>
        <ErrorLine text={error} />
        <Button type="submit" variant="primary" full disabled={busy || !account}>
          {busy ? 'Bekle…' : 'Kasayı kurtar'}
        </Button>
      </form>
      <p className="mt-3 text-xs text-muted">
        Hesap şifren değişince öbür cihazların yeniden giriş isteyebilir.
      </p>
      <div className="mt-3 text-center">
        <Button size="sm" variant="quiet" onClick={onReset}>
          Kurtaramıyorum, kasayı sıfırla
        </Button>
      </div>
    </Sheet>
  );
}

/** Kasa açıkken mail ile kurtarmayı açma ve kapatma. */
function RecoverySettingsSheet({
  store,
  meta,
  onClose,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  onClose: () => void;
  onToast: Toast;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const user = cloudUser(store);
  const enabled = isRecoverable(store, meta);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (enabled) {
        await (await loadRecovery()).deleteRecoveryKey();
        await store.repo.vault.saveMeta({
          ...meta,
          recoveryUid: undefined,
          updatedAt: new Date().toISOString(),
        });
      } else if (!(await enableRecovery(store, meta, password))) {
        setError('Kasa şifresi yanlış.');
        setBusy(false);
        return;
      }
      await store.reload();
      onToast(enabled ? 'Mail ile kurtarma kapatıldı' : 'Mail ile kurtarma açıldı');
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Mail ile kurtarma" onClose={onClose}>
      {!user ? (
        <p className="text-sm text-ink-soft">
          Kasa şifreni unutursan mailinle kurtarabilmek için önce Ayarlar’dan bulut hesabı aç ya da
          hesabına gir, sonra buraya dön.
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="mb-3 text-sm text-ink-soft">
            {enabled ? 'Açık. ' : 'Kapalı. '}Kasa şifreni unutursan{' '}
            <b className="break-all">{user.email}</b> adresine gelen maille yeni şifre
            belirleyebilirsin.
          </p>
          <p className="mb-3 rounded-xl bg-warn-soft p-3 text-xs text-ink-soft">
            Bunun için kasanın yedek anahtarı bulut hesabında durur; hesabına ya da mailine giren
            kasayı da açabilir. İkisinin şifresi güçlü olsun.
          </p>
          {!enabled && (
            <Field label="Açmak için kasa şifreni yaz">
              <PasswordInput value={password} onChange={setPassword} autoFocus />
            </Field>
          )}
          <ErrorLine text={error} />
          <Button
            type="submit"
            variant={enabled ? 'danger' : 'primary'}
            full
            disabled={busy || (!enabled && !password)}
          >
            {busy ? 'Bekle…' : enabled ? 'Kurtarmayı kapat' : 'Kurtarmayı aç'}
          </Button>
        </form>
      )}
    </Sheet>
  );
}

const RESET_WORD = 'SİL';

function ResetSheet({
  store,
  meta,
  onClose,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  onClose: () => void;
  onToast: Toast;
}) {
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <Sheet open title="Kasayı sıfırla" onClose={onClose}>
      <p className="mb-3 text-sm text-ink-soft">
        {!isRecoverable(store, meta) &&
          'Bu kasada mail ile kurtarma açılmamış, unutulan şifre geri getirilemez. '}
        Yeniden başlamak için kasadaki <b>bütün şifreler
        kalıcı olarak silinir</b>. Ödeme kayıtların etkilenmez.
      </p>
      <Field label={`Onaylamak için ${RESET_WORD} yaz`}>
        <input className={inputClass} value={word} onChange={(e) => setWord(e.target.value)} />
      </Field>
      <ErrorLine text={error} />
      <Button
        variant="danger"
        full
        disabled={word.trim().toLocaleUpperCase('tr') !== RESET_WORD}
        onClick={async () => {
          try {
            await store.repo.vault.clear();
            // Silinen kasanın anahtarı bulutta kalmasın; silinemezse zararı yok
            if (isRecoverable(store, meta)) {
              await loadRecovery().then((r) => r.deleteRecoveryKey()).catch(() => undefined);
            }
            onClose();
            await store.reload();
            onToast('Kasa sıfırlandı');
          } catch (e) {
            setError(errorText(e));
          }
        }}
      >
        Bütün şifreleri sil ve sıfırla
      </Button>
    </Sheet>
  );
}

function VaultList({
  store,
  meta,
  vaultKey,
  weak,
  onChanged,
  onLock,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  vaultKey: CryptoKey;
  weak: boolean;
  /** Kasa şifresi yenilendi. */
  onChanged: () => void;
  onLock: () => void;
  onToast: Toast;
}) {
  const { entries } = store.vault;
  const [items, setItems] = useState<Item[] | null>(null);
  const [broken, setBroken] = useState(0);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ initial: VaultSecret; id?: string } | null>(null);
  const [changing, setChanging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      entries
        .filter((entry) => !entry.deletedAt)
        .map((entry) =>
          openSecret(vaultKey, entry).then(
            (secret): Item => ({ ...secret, id: entry.id }),
            () => null,
          ),
        ),
    ).then((opened) => {
      if (cancelled) return;
      const good = opened.filter((item): item is Item => item !== null);
      setItems(good.sort((a, b) => a.title.localeCompare(b.title, 'tr')));
      setBroken(opened.length - good.length);
    });
    return () => {
      cancelled = true;
    };
  }, [entries, vaultKey]);

  const needle = query.trim().toLocaleLowerCase('tr');
  const visible = (items ?? []).filter((item) =>
    `${item.title} ${item.username} ${item.note}`.toLocaleLowerCase('tr').includes(needle),
  );

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} panoya kopyalandı`);
    } catch {
      onToast('Kopyalanamadı');
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[17px] font-semibold">Şifrelerim</h2>
        {items && items.length > 0 && (
          <Button size="sm" onClick={() => setExporting(true)}>
            📄 Liste al
          </Button>
        )}
        <Button size="sm" onClick={() => setChanging(true)}>
          Kasa şifresini değiştir
        </Button>
        {store.cloudConfigured && (
          <Button size="sm" onClick={() => setRecovery(true)}>
            ✉ Mail ile kurtarma: {isRecoverable(store, meta) ? 'açık' : 'kapalı'}
          </Button>
        )}
        <Button size="sm" onClick={onLock}>
          🔒 Kilitle
        </Button>
      </div>

      {weak && (
        <div className="flex items-center gap-3 rounded-xl bg-warn-soft p-3">
          <p className="min-w-0 flex-1 text-xs text-ink-soft">
            <b className="text-warn">Kasa şifren zayıf.</b> Kolay tahmin edilebilir; harf ve rakam
            içeren {VAULT_PASSWORD_LENGTH} haneli bir şifre seç. Kayıtların silinmez.
          </p>
          <Button size="sm" variant="primary" onClick={() => setChanging(true)}>
            Değiştir
          </Button>
        </div>
      )}

      <Button variant="primary" size="lg" full onClick={() => setEditing({ initial: EMPTY })}>
        + Şifre ekle
      </Button>

      {items && items.length > 4 && (
        <input
          className={inputClass}
          value={query}
          placeholder="Ara…"
          onChange={(e) => setQuery(e.target.value)}
        />
      )}

      {broken > 0 && (
        <p className="text-xs text-danger">{broken} kayıt açılamadı (veri bozuk olabilir).</p>
      )}

      {items?.length === 0 && (
        <EmptyState icon="🔑" title="Kasa boş" hint="Örneğin e-Devlet şifreni ekleyerek başla." />
      )}
      {needle !== '' && visible.length === 0 && (
        <p className="py-6 text-center text-sm text-muted">Eşleşen kayıt yok.</p>
      )}

      <div className="space-y-2">
        {visible.map((item) => (
          <SecretCard
            key={item.id}
            item={item}
            onCopy={copy}
            onEdit={() => {
              const { id, ...initial } = item;
              setEditing({ initial, id });
            }}
          />
        ))}
      </div>

      {editing && (
        <SecretSheet
          initial={editing.initial}
          isNew={!editing.id}
          onClose={() => setEditing(null)}
          onSave={async (secret) => {
            await store.repo.vault.saveEntry(await sealSecret(vaultKey, secret, editing.id));
            await store.reload();
            setEditing(null);
            onToast('Şifre kaydedildi');
          }}
          onDelete={async () => {
            await store.repo.vault.saveEntry(vaultTombstone(editing.id!));
            await store.reload();
            setEditing(null);
            onToast('Kayıt silindi');
          }}
        />
      )}

      {exporting && items && (
        <ExportSheet
          store={store}
          items={items}
          onClose={() => setExporting(false)}
          onToast={onToast}
        />
      )}

      {recovery && (
        <RecoverySettingsSheet
          store={store}
          meta={meta}
          onClose={() => setRecovery(false)}
          onToast={onToast}
        />
      )}

      {changing && (
        <ChangePasswordSheet
          store={store}
          meta={meta}
          onClose={() => setChanging(false)}
          onChanged={onChanged}
          onToast={onToast}
        />
      )}
    </>
  );
}

/** Bütün şifrelerin PDF ya da Excel dökümü. */
function ExportSheet({
  store,
  items,
  onClose,
  onToast,
}: {
  store: Store;
  items: Item[];
  onClose: () => void;
  onToast: Toast;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (kind: DocumentKind) => {
    setBusy(true);
    setError(null);
    try {
      const doc = secretsToDoc(items, store.settings.documentOwner, store.today);
      onToast((await saveDocument(kind, doc)).message);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet open title={`Şifre listesi (${items.length} kayıt)`} onClose={onClose}>
      <p className="mb-4 rounded-xl bg-warn-soft p-3 text-xs text-ink-soft">
        <b className="text-warn">Şifreler dosyada açık yazılır.</b> Dosyayı eline geçiren herkes
        hepsini okuyabilir; işin bitince sil.
      </p>
      <ErrorLine text={error} />
      <div className="space-y-2">
        <Button variant="primary" size="lg" full disabled={busy} onClick={() => void save('pdf')}>
          📄 PDF kaydet
        </Button>
        <Button variant="primary" size="lg" full disabled={busy} onClick={() => void save('excel')}>
          📊 Excel kaydet
        </Button>
      </div>
    </Sheet>
  );
}

function SecretCard({
  item,
  onCopy,
  onEdit,
}: {
  item: Item;
  onCopy: (text: string, label: string) => void;
  onEdit: () => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5">
      <p className="font-medium break-words">{item.title}</p>
      {item.username && <p className="mt-1 text-sm break-all text-ink-soft">{item.username}</p>}
      {item.password && (
        <p className="mt-1 font-mono text-sm break-all">
          {shown ? item.password : '••••••••'}
          {passwordStrength(item.password) === 'zayıf' && (
            <span className="ml-2 rounded-md bg-warn-soft px-1.5 py-0.5 font-sans text-[11px] text-warn">
              zayıf
            </span>
          )}
        </p>
      )}
      {item.note && (
        <p className="mt-1 text-xs break-words whitespace-pre-wrap text-muted">
          {shown ? item.note : 'Not gizli — görmek için Göster'}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(item.password || item.note) && (
          <Button size="sm" onClick={() => setShown(!shown)}>
            {shown ? 'Gizle' : '👁 Göster'}
          </Button>
        )}
        {item.password && (
          <Button size="sm" onClick={() => onCopy(item.password, 'Şifre')}>
            Şifreyi kopyala
          </Button>
        )}
        {item.username && (
          <Button size="sm" onClick={() => onCopy(item.username, 'Kullanıcı adı')}>
            Kullanıcı adını kopyala
          </Button>
        )}
        <Button size="sm" onClick={onEdit}>
          ✎ Düzenle
        </Button>
      </div>
    </div>
  );
}

function SecretSheet({
  initial,
  isNew,
  onClose,
  onSave,
  onDelete,
}: {
  initial: VaultSecret;
  isNew: boolean;
  onClose: () => void;
  onSave: (secret: VaultSecret) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const set = (patch: Partial<VaultSecret>) => setForm((f) => ({ ...f, ...patch }));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet open title={isNew ? 'Yeni şifre' : 'Şifreyi düzenle'} onClose={onClose}>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => onSave({ ...form, title: form.title.trim() }));
        }}
      >
        <Field label="Başlık">
          <input
            className={inputClass}
            value={form.title}
            placeholder="e-Devlet"
            onChange={(e) => set({ title: e.target.value })}
          />
        </Field>
        <Field label="Kullanıcı adı / T.C. no (isteğe bağlı)">
          <input
            className={inputClass}
            value={form.username}
            autoCapitalize="none"
            onChange={(e) => set({ username: e.target.value })}
          />
        </Field>
        <Field label="Şifre">
          <input
            className={`${inputClass} font-mono`}
            value={form.password}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => set({ password: e.target.value })}
          />
        </Field>
        <PasswordTools password={form.password} onGenerate={(password) => set({ password })} />
        <Field label="Not (isteğe bağlı)">
          <textarea
            className={inputClass}
            rows={3}
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </Field>
        <ErrorLine text={error} />
        <div className="flex gap-2">
          {!isNew && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => (confirming ? void run(onDelete) : setConfirming(true))}
            >
              {confirming ? 'Kalıcı silinsin mi?' : 'Sil'}
            </Button>
          )}
          <Button type="submit" variant="primary" full disabled={busy || !form.title.trim()}>
            Kaydet
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

const STRENGTH_STYLE = {
  zayıf: { bar: 'w-1/3 bg-danger', text: 'text-danger' },
  orta: { bar: 'w-2/3 bg-warn', text: 'text-warn' },
  güçlü: { bar: 'w-full bg-ok', text: 'text-ok' },
} as const;

/** Yazılan şifrenin gücü ve rastgele güçlü şifre üretme. */
function PasswordTools({
  password,
  onGenerate,
}: {
  password: string;
  onGenerate: (password: string) => void;
}) {
  const [options, setOptions] = useState<GeneratorOptions>(DEFAULT_GENERATOR);
  const strength = passwordStrength(password);
  const none = !options.letters && !options.digits && !options.symbols;
  const kinds = [
    ['letters', 'Harf'],
    ['digits', 'Rakam'],
    ['symbols', 'İşaret'],
  ] as const;

  return (
    <div className="mb-3.5 space-y-3 rounded-xl border border-line p-3">
      {password && (
        <div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${STRENGTH_STYLE[strength].bar}`} />
          </div>
          <p className={`mt-1 text-xs ${STRENGTH_STYLE[strength].text}`}>Bu şifre {strength}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {kinds.map(([key, label]) => (
          <label key={key} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={options[key]}
              onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
            />
            {label}
          </label>
        ))}
      </div>
      <label className="flex items-center gap-3 text-xs text-ink-soft">
        <span className="tnum shrink-0">Uzunluk: {options.length}</span>
        <input
          type="range"
          className="min-w-0 flex-1"
          min={12}
          max={32}
          value={options.length}
          onChange={(e) => setOptions({ ...options, length: Number(e.target.value) })}
        />
      </label>
      <Button full disabled={none} onClick={() => onGenerate(generatePassword(options))}>
        🎲 Güçlü şifre üret
      </Button>
    </div>
  );
}

function ChangePasswordSheet({
  store,
  meta,
  onChanged,
  onClose,
  onToast,
}: {
  store: Store;
  meta: VaultMeta;
  onChanged: () => void;
  onClose: () => void;
  onToast: Toast;
}) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const problem = newPasswordProblem(password, again);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const next = await changeVaultPassword(meta, current, password);
      if (next) {
        await store.repo.vault.saveMeta(next);
        await store.reload();
        onChanged();
        onClose();
        onToast('Kasa şifresi değişti');
        return;
      }
      setError('Şimdiki kasa şifresi yanlış.');
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };

  return (
    <Sheet open title="Kasa şifresini değiştir" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Şimdiki kasa şifresi">
          <PasswordInput value={current} onChange={setCurrent} />
        </Field>
        <Field label="Yeni kasa şifresi">
          <PasswordInput value={password} onChange={setPassword} isNew />
        </Field>
        <RuleList password={password} />
        <Field label="Yeni kasa şifresi (tekrar)">
          <PasswordInput value={again} onChange={setAgain} isNew />
        </Field>
        <ErrorLine text={error} />
        <Button type="submit" variant="primary" full disabled={busy || !current}>
          {busy ? 'Değiştiriliyor…' : 'Değiştir'}
        </Button>
      </form>
    </Sheet>
  );
}
