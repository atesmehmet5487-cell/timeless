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
  openSecret,
  openVault,
  sealSecret,
  vaultTombstone,
  type VaultMeta,
  type VaultSecret,
} from '../services/vault';
import {
  DEFAULT_GENERATOR,
  generatePassword,
  isStrongPassword,
  passwordRules,
  passwordStrength,
  type GeneratorOptions,
} from '../services/password';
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
          onCreated={(vaultId, created) => {
            setOpen({ vaultId, key: created, weak: false });
            onToast('Kasa kuruldu');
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
      autoFocus={autoFocus}
      autoComplete={isNew ? 'new-password' : 'off'}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Yeni şifre + tekrarı; sorun varsa metnini, yoksa null döner. */
function newPasswordProblem(password: string, again: string): string | null {
  if (!isStrongPassword(password)) return 'Şifre listedeki kuralların hepsine uymalı.';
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
  onCreated: (vaultId: string, key: CryptoKey) => void;
}) {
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
      await store.reload();
      onCreated(meta.id, key);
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
      <p className="mb-3 text-xs text-warn">
        Bu şifreyi unutma: hiçbir yerde saklanmaz, unutulursa kayıtlar geri getirilemez.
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
  const [resetting, setResetting] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const key = await openVault(meta, password);
      if (key) {
        onOpen(key, !isStrongPassword(password));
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
        <Button size="sm" variant="quiet" onClick={() => setResetting(true)}>
          Şifremi unuttum
        </Button>
      </div>
      {resetting && (
        <ResetSheet store={store} onClose={() => setResetting(false)} onToast={onToast} />
      )}
    </form>
  );
}

const RESET_WORD = 'SİL';

function ResetSheet({
  store,
  onClose,
  onToast,
}: {
  store: Store;
  onClose: () => void;
  onToast: Toast;
}) {
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <Sheet open title="Kasayı sıfırla" onClose={onClose}>
      <p className="mb-3 text-sm text-ink-soft">
        Unutulan kasa şifresi geri getirilemez. Yeniden başlamak için kasadaki <b>bütün şifreler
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
        <Button size="sm" onClick={() => setChanging(true)}>
          Kasa şifresini değiştir
        </Button>
        <Button size="sm" onClick={onLock}>
          🔒 Kilitle
        </Button>
      </div>

      {weak && (
        <div className="flex items-center gap-3 rounded-xl bg-warn-soft p-3">
          <p className="min-w-0 flex-1 text-xs text-ink-soft">
            <b className="text-warn">Kasa şifren zayıf.</b> Kolay tahmin edilebilir; harf, rakam ve
            işaret içeren daha uzun bir şifre seç. Kayıtların silinmez.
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
