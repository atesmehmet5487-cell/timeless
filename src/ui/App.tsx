import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { categoryKind, type EntryKind } from '../domain/category';
import * as D from '../domain/date';
import { createPayment, findDuplicate, type NewPaymentInput } from '../domain/payment';
import { speakableSummary } from '../domain/summary';
import type { ISODate, Occurrence, Payment } from '../domain/types';
import { listenBackButton, useBack } from '../services/back';
import type { UndoEntry } from '../domain/undo';
import { desktop } from '../services/desktop';
import { useLicense } from '../services/license';
import { canExit } from '../services/exit';
import { registerNotificationActions } from '../services/notify';
import { speak, stopSpeaking, warmUpVoices } from '../services/tts';
import { useStore } from '../store';
import { AddButton, Button } from './components';
import { AuthSheet } from './AuthSheet';
import { DeferSheet } from './DeferSheet';
import { ExitSheet } from './ExitSheet';
import { Icon, type IconName } from './icons';
import { LicenseNotice, LicenseScreen } from './LicenseScreen';
import { LockScreen } from './LockScreen';
import { OccurrenceRow } from './OccurrenceRow';
import { PaymentsScreen } from './PaymentsScreen';
import { PlanSheet } from './PlanSheet';
import { ReportScreen, type ReportView } from './ReportScreen';
import { ContactsSheet, ShareSheet } from './ShareSheet';
import { SettingsScreen } from './SettingsScreen';
import { PaymentSheet, draftFromPayment, emptyDraft, type PaymentDraft } from './PaymentSheet';
import { TodayScreen } from './TodayScreen';
import { TitleBar } from './TitleBar';
import { Toast, useToast } from './Toast';
import { VaultScreen } from './VaultScreen';

type Tab = 'today' | 'payments' | 'report' | 'vault' | 'settings';

const TABS: [Tab, string, IconName][] = [
  ['today', 'Takvim', 'calendar'],
  ['payments', 'Kayıtlar', 'list'],
  ['report', 'Gelir/Gider', 'chart'],
  ['vault', 'Şifreler', 'lock'],
  ['settings', 'Ayarlar', 'settings'],
];

/** Üst bardaki hızlı eylem simgesi. */
function IconButton({
  children,
  label,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className="grid h-9 w-9 place-items-center rounded-xl max-[360px]:h-8 max-[360px]:w-8 kabarik-k bg-surface text-ink-soft transition hover:text-ink active:scale-95"
    >
      {children}
    </button>
  );
}

export function App() {
  const store = useStore();
  const license = useLicense();
  const [tab, setTab] = useState<Tab>('today');
  const [date, setDate] = useState<ISODate>(D.today());
  /** Takvimde görünen ay — gün seçimi ayı da takip eder. */
  const [month, setMonth] = useState<ISODate>(D.startOfMonth(D.today()));

  const selectDate = useCallback((next: ISODate) => {
    setDate(next);
    setMonth(D.startOfMonth(next));
  }, []);

  const [sheet, setSheet] = useState<{
    draft: PaymentDraft;
    kind: EntryKind;
    editing?: Payment;
  } | null>(null);
  const [reportView, setReportView] = useState<ReportView>('summary');
  const [deferring, setDeferring] = useState<Occurrence | null>(null);
  /** Mükerrer uyarısı gösterilen kayıt — ikinci kaydet onay sayılır. */
  const [pendingDuplicate, setPendingDuplicate] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareDate, setShareDate] = useState<ISODate>(D.today());
  const [contactsOpen, setContactsOpen] = useState(false);
  const { toast, show } = useToast();
  /** PIN kurulmuşsa uygulama kilitli başlar. */
  const [unlocked, setUnlocked] = useState(false);

  /** Satırı kalkan kaydın geri alma şeridi kapatıldıysa o işlem. */
  const [dismissedUndo, setDismissedUndo] = useState<UndoEntry | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  /** Plan saati geldi; kayıt olduğu görülünce pencere öne gelir. */
  const [planDue, setPlanDue] = useState(false);

  useEffect(() => warmUpVoices(), []);

  // Çarpı pencereyi yalnızca gizler; yeniden açılınca PIN sorulsun diye
  // kilit, pencere daha görünürken çizilir (flushSync)
  useEffect(
    () =>
      desktop()?.onHide(() =>
        flushSync(() => {
          setUnlocked(false);
          setPlanOpen(false);
          setExitOpen(false);
        }),
      ),
    [],
  );

  const { reload, ready } = store;
  useEffect(
    () =>
      desktop()?.onPlan((auto) => {
        // Bilgisayar uykudan yeni dönmüş olabilir: gün ve kayıtlar tazelenir
        void reload().finally(() => (auto ? setPlanDue(true) : setPlanOpen(true)));
      }),
    [reload],
  );
  useEffect(() => {
    if (ready) void desktop()?.ready();
  }, [ready]);

  const hasPlan = [store.planFor(store.today), store.incomePlanFor(store.today)].some(
    (p) =>
      p.overdue.length > 0 || p.items.some((o) => o.status !== 'paid' && o.status !== 'skipped'),
  );
  // Hesap açıksa bulut kayıtları beklenir; cihazdaki eski kopyaya bakılmaz
  const settled = !store.session || store.mode === 'cloud';
  const licenseOk = license.status?.state !== 'expired';
  useEffect(() => {
    if (!planDue) return;
    const open = () => {
      setPlanDue(false);
      if (!hasPlan || !licenseOk) return;
      setPlanOpen(true);
      void desktop()?.show();
    };
    // Kayıt görünmüyorsa bulutun gelmesi için kısa süre beklenir
    const timer = setTimeout(open, hasPlan && settled ? 0 : 15_000);
    return () => clearTimeout(timer);
  }, [planDue, hasPlan, settled, licenseOk]);

  // Geri tuşu: önce açık panel kapanır, sonra Takvim'e dönülür, oradan çıkılır
  useEffect(() => listenBackButton(), []);
  const locked = !!store.settings.pinHash && !unlocked;
  useBack(tab !== 'today' && !locked, () => setTab('today'));

  // İlk girişte cihaz kayıtları buluta taşındıysa kullanıcıya söyle
  useEffect(() => {
    if (!store.cloudNotice) return;
    // Bulut uyarıları uzun olabiliyor; okunacak kadar dursun
    show(store.cloudNotice, 8000);
    store.dismissCloudNotice();
  }, [store.cloudNotice, store, show]);

  // Tema seçimi belgeye uygulanır; CSS değişkenleri buradan okunur
  useEffect(() => {
    const root = document.documentElement;
    if (store.settings.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = store.settings.theme;
    root.dataset.accent = store.settings.accent;
  }, [store.settings.theme, store.settings.accent]);

  // Bildirimdeki "Ödendi" düğmesi ve bildirime dokunma
  useEffect(() => {
    void registerNotificationActions({
      onMarkPaid: (paymentId, originalDate) => {
        const target = store
          .rangeFor(D.addDays(originalDate, -1), D.addDays(originalDate, 1))
          .find((o) => o.paymentId === paymentId && o.originalDate === originalDate);
        if (target) void store.setOccurrenceStatus(target, { status: 'paid' });
      },
      onOpen: (date) => {
        setTab('today');
        selectDate(date);
      },
    });
  }, [store, selectDate]);

  const plan = store.planFor(date);
  const openNew = (kind: EntryKind = 'expense') =>
    setSheet({ draft: emptyDraft(date, kind), kind });
  const openEdit = (payment: Payment, kind: EntryKind = 'expense') =>
    setSheet({ draft: draftFromPayment(payment), kind, editing: payment });

  const savePayment = async (input: NewPaymentInput) => {
    const income = sheet?.kind === 'income';
    // Aynı başlık + aynı tekrar kuralı: büyük ihtimalle yanlışlıkla iki kez giriliyor
    if (!sheet?.editing) {
      const candidate = createPayment(input, store.settings);
      const duplicate = findDuplicate(income ? store.incomes : store.payments, candidate);
      if (duplicate && duplicate.id !== pendingDuplicate) {
        setPendingDuplicate(duplicate.id);
        show(`"${duplicate.title}" zaten kayıtlı. Yine de eklemek için tekrar Kaydet'e bas.`);
        return;
      }
    }
    setPendingDuplicate(null);

    if (sheet?.editing) {
      const base = sheet.editing;
      const fresh = createPayment(input, store.settings);
      const next = { ...base, ...fresh, id: base.id, createdAt: base.createdAt };
      await (income ? store.updateIncome(next) : store.updatePayment(next));
      show('Kayıt güncellendi');
    } else {
      await (income ? store.addIncome(input) : store.addPayment(input));
      show(income ? 'Gelir kaydedildi' : 'Ödeme kaydedildi');
    }
    setSheet(null);
  };

  const undo = async (entry: UndoEntry) => {
    const done = await store.undo(entry);
    show(
      done
        ? `Geri alındı: ${entry.label}`
        : 'Geri alınamadı: kayıt bu arada başka bir yerden değiştirilmiş.',
    );
  };

  const row = (o: Occurrence, kind: EntryKind = 'expense') => {
    const entry = store.undoFor(o.paymentId, o.originalDate);
    return (
      <OccurrenceRow
        key={`${o.paymentId}-${o.originalDate}`}
        occurrence={o}
        kind={kind}
        categories={store.settings}
        onCopyIban={async (iban) => {
          await navigator.clipboard?.writeText(iban).catch(() => undefined);
          show('IBAN panoya kopyalandı');
        }}
        onPaid={() => void store.setOccurrenceStatus(o, { status: 'paid' })}
        onDefer={() => setDeferring(o)}
        onEdit={() => openEdit(o.payment, kind)}
        onUndo={
          entry
            ? () => void undo(entry)
            : // Program yeniden açılınca işlem listesi boşalır; ödendi yine kaldırılabilsin
              o.status === 'paid'
              ? () => void store.clearOccurrenceStatus(o)
              : undefined
        }
      />
    );
  };

  const paymentRow = (o: Occurrence) => row(o);

  const readAloud = useCallback(
    (which = plan) => {
      if (!store.settings.ttsEnabled) {
        show('Sesli okuma Ayarlar’dan kapalı.');
        return;
      }
      stopSpeaking();
      speak(speakableSummary(which, store.today));
    },
    [plan, store.today, store.settings.ttsEnabled, show],
  );

  if (!store.ready || license.loading) {
    return <div className="grid h-full place-items-center text-muted">Yükleniyor…</div>;
  }

  if (store.settings.pinHash && locked) {
    return (
      <div className="flex h-full flex-col">
        <TitleBar />
        <LockScreen hash={store.settings.pinHash} onUnlock={() => setUnlocked(true)} />
      </div>
    );
  }

  if (__LICENSE__ && license.status?.state === 'expired') {
    return (
      <div className="flex h-full flex-col">
        <TitleBar />
        <LicenseScreen license={license} status={license.status} repo={store.repo} />
      </div>
    );
  }

  const { lastUndo } = store;
  const removed = lastUndo?.gone ? lastUndo : null;

  const dark =
    store.settings.theme === 'dark' ||
    (store.settings.theme === 'system' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const quickActions = (
    <>
      <IconButton label="Günün listesini sesli oku" onClick={() => readAloud()}>
        <Icon name="sound" />
      </IconButton>
      <IconButton
        label="Günün planını gönder"
        onClick={() => {
          setShareDate(date);
          setShareOpen(true);
        }}
      >
        <Icon name="send" />
      </IconButton>
      {canExit() && (
        <IconButton label="Güvenli çıkış" onClick={() => setExitOpen(true)}>
          <Icon name="exit" />
        </IconButton>
      )}
    </>
  );

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      {__LICENSE__ && (
        <LicenseNotice status={license.status} onOpen={() => setTab('settings')} />
      )}
      {/*
        Telefonda tek sütun (APK görünümü korunur); masaüstünde sekmeler sol
        menüye taşınır, içerik iki sütuna açılır. Kırılma noktası 1024px.
      */}
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden lg:max-w-[1400px] lg:flex-row">
      {/*
        Üst barda metin başlık yok: pencere/sekme adı zaten "Timeless — Ödeme
        Asistanı". Kazanılan yer sekmelere ve hızlı eylem simgelerine gidiyor.
      */}
      {/*
        Dar telefonlarda sekmeler + simgeler yan yana sığmıyordu: önce "gönder"
        simgesi ekranın dışında kaldı, sonra "Ayarlar" sekmesi "Aya" diye
        kesildi. Bu yüzden 480px altında simgeler alttaki "Ödeme ekle"
        düğmesinin yanına iner, üst satır sekmelere kalır.
      */}
      <header className="safe-top sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-canvas/90 px-3 py-2.5 max-[360px]:gap-1.5 max-[360px]:px-2 backdrop-blur lg:kabarik lg:static lg:my-5 lg:ml-5 lg:w-56 lg:shrink-0 lg:flex-col lg:items-stretch lg:justify-start lg:gap-6 lg:rounded-3xl lg:border-0 lg:p-4">
        <div className="hidden items-center gap-2.5 px-1 pt-2 text-lg font-bold tracking-tight lg:flex">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-base text-white">T</span>
          Timeless
        </div>
        <nav className="no-scrollbar basik flex min-w-0 max-[479px]:flex-1 gap-0.5 overflow-x-auto rounded-xl p-1 text-xs lg:flex-col lg:gap-1.5 lg:overflow-visible lg:p-0 lg:text-sm lg:shadow-none">
          {TABS.map(([value, label, icon]) => (
            <button
              key={value}
              onClick={() => setTab(value)}
              aria-current={tab === value ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap rounded-lg max-[479px]:flex-auto px-2 py-1.5 max-[360px]:px-1.5 font-medium transition lg:flex lg:items-center lg:gap-3 lg:rounded-xl lg:px-3 lg:py-2.5 ${
                tab === value
                  ? 'kabarik-k bg-surface text-ink lg:basik lg:font-semibold'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span className={`hidden lg:block ${tab === value ? 'text-accent' : ''}`}>
                <Icon name={icon} />
              </span>
              {label}
            </button>
          ))}
        </nav>

        <div className="flex shrink-0 gap-1.5 max-[479px]:hidden lg:mt-auto lg:gap-3 lg:px-1">
          {quickActions}
        </div>
        <button
          onClick={() =>
            void store.saveSettings({ ...store.settings, theme: dark ? 'light' : 'dark' })
          }
          className="kabarik-k hidden items-center gap-3 rounded-xl bg-surface px-3 py-2.5 text-sm font-medium text-ink-soft transition hover:text-ink active:basik lg:flex"
        >
          <Icon name={dark ? 'sun' : 'moon'} />
          {dark ? 'Açık tema' : 'Koyu tema'}
        </button>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">

      <main className="flex-1 overflow-y-auto px-4 py-4 lg:px-7 lg:py-6">
        {tab === 'today' && (
          <TodayScreen
            store={store}
            date={date}
            month={month}
            onChangeDate={selectDate}
            onChangeMonth={setMonth}
            onAdd={openNew}
            row={row}
          />
        )}
        {tab === 'payments' && (
          <PaymentsScreen store={store} onEdit={(p) => openEdit(p)} onUndo={undo} row={paymentRow} />
        )}
        {tab === 'report' && (
          <ReportScreen
            store={store}
            view={reportView}
            onChangeView={setReportView}
            incomeRow={(o) => row(o, 'income')}
            onResult={show}
          />
        )}
        {tab === 'vault' && <VaultScreen store={store} onToast={show} />}
        {tab === 'settings' && (
          <SettingsScreen
            store={store}
            license={license}
            onToast={show}
            onOpenAuth={() => setAuthOpen(true)}
            onExit={canExit() ? () => setExitOpen(true) : undefined}
          />
        )}
      </main>

      {/* Silinen ya da geç ödenen kaydın satırı kalmadığı için geri alma burada durur */}
      {removed && removed !== dismissedUndo && (
        <div className="flex items-center gap-2 border-t border-line bg-warn-soft px-4 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">Son işlem: {removed.label}</span>
          <Button size="sm" variant="primary" onClick={() => undo(removed)}>
            ↩ Geri al
          </Button>
          <Button size="sm" onClick={() => setDismissedUndo(removed)}>
            Kapat
          </Button>
        </div>
      )}

      {/* Geniş ekranda düğme tüm genişliği kaplamasın */}
      {tab !== 'vault' && (
        <div className="safe-bottom border-t border-line bg-surface/90 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex items-center gap-4 max-[479px]:gap-2.5 lg:max-w-lg">
            <AddButton kind="income" onClick={() => openNew('income')}>
              Gelir<span className="max-[479px]:hidden"> ekle</span>
            </AddButton>
            <AddButton kind="expense" onClick={() => openNew()}>
              Ödeme<span className="max-[479px]:hidden"> ekle</span>
            </AddButton>
            <div className="flex shrink-0 gap-1.5 min-[480px]:hidden">{quickActions}</div>
          </div>
        </div>
      )}
      </div>

      {planOpen && (
        <PlanSheet
          store={store}
          row={row}
          onClose={() => setPlanOpen(false)}
          onResult={(message) => show(message, 6000)}
          onManageContacts={() => setContactsOpen(true)}
        />
      )}

      {sheet && (
        <PaymentSheet
          open
          initial={sheet.draft}
          kind={sheet.kind}
          previous={sheet.editing?.recurrence}
          title={
            sheet.kind === 'income'
              ? sheet.editing
                ? 'Geliri düzenle'
                : 'Yeni gelir'
              : sheet.editing
                ? 'Ödemeyi düzenle'
                : 'Yeni ödeme'
          }
          onClose={() => {
            setSheet(null);
            setPendingDuplicate(null);
          }}
          onSave={savePayment}
          categories={store.settings}
          onAddCategory={async (category) => {
            await store.saveSettings({
              ...store.settings,
              customCategories: [...store.settings.customCategories, category],
            });
            show(`"${category.label}" kategorisi eklendi`);
          }}
          onDelete={
            sheet.editing
              ? async () => {
                  const target = sheet.editing!;
                  await (sheet.kind === 'income'
                    ? store.trashIncome(target)
                    : store.trashPayment(target.id));
                  setSheet(null);
                  show('Çöp kutusuna taşındı');
                }
              : undefined
          }
        />
      )}

      <DeferSheet
        occurrence={deferring}
        income={!!deferring && categoryKind(deferring.payment.category) === 'income'}
        onClose={() => setDeferring(null)}
        onDefer={async (to) => {
          if (deferring) {
            await store.setOccurrenceStatus(deferring, { status: 'deferred', deferredTo: to });
            show(`${deferring.payment.title} → ${D.formatShortTR(to)}`);
          }
          setDeferring(null);
        }}
      />

      <AuthSheet open={authOpen} onClose={() => setAuthOpen(false)} onResult={show} />

      <ShareSheet
        open={shareOpen}
        store={store}
        date={shareDate}
        onClose={() => setShareOpen(false)}
        onResult={show}
        onManageContacts={() => setContactsOpen(true)}
      />

      <ContactsSheet
        open={contactsOpen}
        store={store}
        onClose={() => setContactsOpen(false)}
        onResult={show}
      />

      {exitOpen && (
        <ExitSheet
          hasPin={!!store.settings.pinHash}
          onClose={() => setExitOpen(false)}
          onResult={show}
        />
      )}

      <Toast message={toast} />
      </div>
    </div>
  );
}
