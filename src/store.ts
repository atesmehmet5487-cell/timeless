/**
 * Uygulama durumu: depoyu okur, ekranlara hazır veriyi ve eylemleri verir.
 * Veri miktarı küçük olduğu için her değişiklikte tamamı yeniden okunur —
 * karmaşık önbellek yönetimine gerek yok.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as D from './domain/date';
import { missingNumbers, nextNumber, withNumbers } from './domain/numbering';
import { createPayment, type NewPaymentInput } from './domain/payment';
import { buildReminders } from './domain/reminders';
import { buildOccurrences, dayPlan, makeOverride } from './domain/schedule';
import {
  applyUndo,
  findOverride,
  lastUndoFor,
  paymentStamp,
  pushUndo,
  type UndoEntry,
} from './domain/undo';
import { DEFAULT_SETTINGS } from './domain/types';
import type { Contact, ISODate, Occurrence, Override, Payment, Settings } from './domain/types';
import type { CloudUser } from './services/cloud';
import { isCloudConfigured } from './services/cloudConfig';
import { migrateLocalToCloud, migrateVaultToCloud } from './services/migrate';
import { getNotifier } from './services/notify';
import { getCloudRepository, getLocalRepository } from './services/platform';
import type { Repository } from './services/repo';
import type { VaultData } from './services/vault';

export interface StoreState {
  ready: boolean;
  today: ISODate;
  payments: Payment[];
  /** Gelirler (çöptekiler dahil); ödemelerden ayrı listedir. */
  incomes: Payment[];
  overrides: Override[];
  contacts: Contact[];
  settings: Settings;
  /** Şifre kasası — içerik şifreli durur, yalnızca kasa ekranında açılır. */
  vault: VaultData;
}

/** Verinin nerede tutulduğu. */
export type DataMode = 'local' | 'cloud';

export function useStore() {
  /** Bulut oturumu: null ise cihaz deposu kullanılır. */
  const [session, setSession] = useState<CloudUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(!isCloudConfigured());
  const [repo, setRepo] = useState<Repository>(() => getLocalRepository());
  const [mode, setMode] = useState<DataMode>('local');
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  /** Cihazda, buluttakinden ayrı bir şifre kasası kaldı mı? */
  const [vaultConflict, setVaultConflict] = useState(false);

  /** Geri alınabilecek işlemler; program kapanınca ve hesap değişince boşalır. */
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);

  const [state, setState] = useState<StoreState>({
    ready: false,
    today: D.today(),
    payments: [],
    incomes: [],
    overrides: [],
    contacts: [],
    settings: DEFAULT_SETTINGS,
    vault: { meta: null, entries: [] },
  });

  const reload = useCallback(async () => {
    // Çöp kutusu ve arşiv ekranları da bu listeden beslenir; ayıklama
    // domain/schedule.activePayments içinde yapılır.
    const [stored, incomes, overrides, contacts, settings, vault] = await Promise.all([
      repo.listPayments({ includeArchived: true, includeDeleted: true }),
      repo.listIncomes(),
      repo.listOverrides(),
      repo.listContacts(),
      repo.getSettings(),
      repo.vault.read(),
    ]);
    // Numarasız kayıtlar (eski sürümden kalanlar) burada numara alır. Yazma
    // beklenmez: çevrimdışıyken bulut yazması bitmez, ekran takılmasın.
    const changes = missingNumbers(stored);
    if (changes.length > 0) {
      repo.setNumbers(changes).catch(() => {
        /* yazılamadıysa sonraki okumada yeniden denenir */
      });
    }
    const payments = withNumbers(stored, changes);
    setState((s) => ({
      ...s,
      ready: true,
      today: D.today(),
      payments,
      incomes,
      overrides,
      contacts,
      settings,
      vault,
    }));
  }, [repo]);

  // Bulut oturumunu izle; giriş/çıkışta depo değişir.
  // Firebase kodu yalnızca burada, yapılandırma varsa yüklenir.
  useEffect(() => {
    if (!isCloudConfigured()) return;
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void import('./services/cloud').then(({ watchSession }) => {
      if (cancelled) return;
      unsubscribe = watchSession((user) => {
        setSession(user);
        setSessionChecked(true);
      });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  /**
   * Oturum açıldığında bulut deposuna geçilir; ilk girişte cihazdaki
   * kayıtlar buluta taşınır. Çıkışta yerel depoya dönülür.
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (session) {
        try {
          const cloud = await getCloudRepository();
          await cloud.init();
          const result = await migrateLocalToCloud(getLocalRepository(), cloud);
          const conflict = await migrateVaultToCloud(getLocalRepository(), cloud);
          if (cancelled) return;
          setVaultConflict(conflict);
          if (result.moved) {
            setCloudNotice(
              result.payments + result.incomes > 0
                ? `Bu cihazdaki ${result.payments + result.incomes} kayıt buluta taşındı`
                : 'Bu cihazdaki işaretlemeler buluta taşındı',
            );
          }
          setUndoStack([]);
          setRepo(cloud);
          setMode('cloud');
        } catch (error) {
          // En olası sebep: e-posta güvenlik kurallarındaki ekip listesinde
          // değil. Sessizce yerelde kalmak yerine söyleyip oturumu kapatıyoruz;
          // yoksa "giriş yaptım ama veri gelmiyor" gibi görünür.
          if (cancelled) return;
          const denied = (error as { code?: string }).code === 'permission-denied';
          setCloudNotice(
            denied
              ? 'Bulut verisine erişilemedi. Çıkıp yeniden giriş yapmayı dene.'
              : 'Bulut verisine ulaşılamadı; kayıtlar bu cihazdan gösteriliyor.',
          );
          if (denied) {
            const { signOutCloud } = await import('./services/cloud');
            await signOutCloud();
          }
        }
      } else {
        setUndoStack([]);
        setRepo(getLocalRepository());
        setMode('local');
        setVaultConflict(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await repo.init();
      await repo.purgeExpiredTrash();
      if (!cancelled) await reload();
    })();
    return () => {
      cancelled = true;
    };
  }, [repo, reload]);

  /**
   * Öbür cihazdaki değişiklikler: bulut deposu haber verince ekran tazelenir.
   * Telefonda uygulama arka plandan dönünce de bir kez okunur — Android
   * arka plandaki bağlantıyı kesmiş olabilir.
   */
  useEffect(() => {
    if (!repo.watch) return;
    const stop = repo.watch(() => void reload());
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [repo, reload]);

  // Gece yarısını geçince "bugün" kendiliğinden ilerlesin
  useEffect(() => {
    const timer = setInterval(() => {
      const now = D.today();
      setState((s) => (s.today === now ? s : { ...s, today: now }));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  /**
   * Veri her değiştiğinde bildirimler baştan kurulur.
   * Tekrar tekrar kurmak sorun değil: kimlikler deterministik, önceki
   * zamanlamalar temizleniyor.
   */
  const reminders = useMemo(
    () =>
      state.ready
        ? buildReminders(state.payments, state.overrides, state.settings, { today: state.today })
        : [],
    [state.ready, state.payments, state.overrides, state.settings, state.today],
  );

  useEffect(() => {
    if (!state.ready) return;
    void getNotifier().schedule(reminders);
  }, [state.ready, reminders]);

  const addPayment = useCallback(
    async (input: NewPaymentInput) => {
      const payment = {
        ...createPayment(input, state.settings),
        no: nextNumber(state.payments),
      };
      await repo.savePayment(payment);
      await reload();
      return payment;
    },
    [repo, reload, state.settings, state.payments],
  );

  /** Kaydı değiştirir ve önceki hâlini geri alma listesine koyar. */
  const changePayment = useCallback(
    async (
      id: string,
      action: string,
      gone: boolean,
      change: () => Promise<void>,
      income = false,
    ) => {
      const read = () => (income ? repo.getIncome(id) : repo.getPayment(id));
      // Kopya: Windows deposu nesneyi yerinde değiştiriyor
      const before = structuredClone(await read());
      await change();
      const after = await read();
      if (before && after) {
        const label = `"${before.title}" ${action}`;
        const entry: UndoEntry = {
          kind: 'payment',
          label,
          paymentId: id,
          income,
          before,
          after: paymentStamp(after),
          gone,
        };
        setUndoStack((stack) => pushUndo(stack, entry));
      }
      await reload();
    },
    [repo, reload],
  );

  const updatePayment = useCallback(
    (payment: Payment) => {
      const archived = !!payment.archivedAt;
      const was = !!state.payments.find((p) => p.id === payment.id)?.archivedAt;
      const action = archived === was ? 'düzenlendi' : archived ? 'arşivlendi' : 'arşivden çıktı';
      return changePayment(payment.id, action, archived && !was, () =>
        repo.savePayment({ ...payment, updatedAt: new Date().toISOString() }),
      );
    },
    [repo, changePayment, state.payments],
  );

  const trashPayment = useCallback(
    (id: string) => changePayment(id, 'silindi', true, () => repo.trashPayment(id)),
    [repo, changePayment],
  );

  const restorePayment = useCallback(
    async (id: string) => {
      await repo.restorePayment(id);
      await reload();
    },
    [repo, reload],
  );

  const purgePayment = useCallback(
    async (id: string) => {
      await repo.purgePayment(id);
      await reload();
    },
    [repo, reload],
  );

  const addIncome = useCallback(
    async (input: NewPaymentInput) => {
      await repo.saveIncome(createPayment(input, state.settings));
      await reload();
    },
    [repo, reload, state.settings],
  );

  const updateIncome = useCallback(
    (income: Payment) =>
      changePayment(
        income.id,
        'düzenlendi',
        false,
        () => repo.saveIncome({ ...income, updatedAt: new Date().toISOString() }),
        true,
      ),
    [repo, changePayment],
  );

  const trashIncome = useCallback(
    (income: Payment) => {
      const now = new Date().toISOString();
      return changePayment(
        income.id,
        'silindi',
        true,
        () => repo.saveIncome({ ...income, deletedAt: now, updatedAt: now }),
        true,
      );
    },
    [repo, changePayment],
  );

  const restoreIncome = useCallback(
    async (income: Payment) => {
      await repo.saveIncome({
        ...income,
        deletedAt: undefined,
        updatedAt: new Date().toISOString(),
      });
      await reload();
    },
    [repo, reload],
  );

  const purgeIncome = useCallback(
    async (id: string) => {
      await repo.purgeIncome(id);
      await reload();
    },
    [repo, reload],
  );

  /** Müdahaleyi değiştirir ve önceki hâlini geri alma listesine koyar. */
  const changeOverride = useCallback(
    async (
      occurrence: Occurrence,
      action: string,
      change: () => Promise<void>,
      gone = false,
    ) => {
      const { paymentId, originalDate, payment } = occurrence;
      const before = structuredClone(await findOverride(repo, paymentId, originalDate));
      await change();
      const after = (await findOverride(repo, paymentId, originalDate))?.updatedAt;
      const label = `"${payment.title}" ${action}`;
      const entry: UndoEntry = {
        kind: 'override',
        label,
        paymentId,
        originalDate,
        before,
        after,
        gone,
      };
      setUndoStack((stack) => pushUndo(stack, entry));
      await reload();
    },
    [repo, reload],
  );

  /** İşlemi geri alır; kayıt bu arada başka yerden değiştiyse false döner. */
  const undo = useCallback(
    async (entry: UndoEntry) => {
      const done = await applyUndo(repo, entry);
      setUndoStack((stack) => stack.filter((e) => e !== entry));
      await reload();
      return done;
    },
    [repo, reload],
  );

  const undoFor = useCallback(
    (paymentId: string, originalDate?: ISODate) => lastUndoFor(undoStack, paymentId, originalDate),
    [undoStack],
  );

  /** Geri alma etiketinde "ödendi" mi "alındı" mı yazılacağı. */
  const isIncome = useCallback(
    (id: string) => state.incomes.some((i) => i.id === id),
    [state.incomes],
  );

  /** Bir örneği ödendi/ertelendi/atlandı olarak işaretler. */
  const setOccurrenceStatus = useCallback(
    (occurrence: Occurrence, patch: Parameters<typeof makeOverride>[1]) =>
      changeOverride(
        occurrence,
        patch.status === 'deferred'
          ? 'ertelendi'
          : isIncome(occurrence.paymentId)
            ? 'alındı yapıldı'
            : 'ödendi yapıldı',
        () => repo.saveOverride(makeOverride(occurrence, patch)),
        // Gecikmeli kayıt ödenince kendi gününe döner, bugünden kalkar
        patch.status === 'paid' && occurrence.overdue,
      ),
    [repo, changeOverride, isIncome],
  );

  /** Müdahaleyi tamamen kaldırır — kalem "bekliyor" haline döner. */
  const clearOccurrenceStatus = useCallback(
    async (occurrence: Occurrence) => {
      const { override } = occurrence;
      if (!override) return;
      await changeOverride(
        occurrence,
        isIncome(occurrence.paymentId) ? 'alınmadı yapıldı' : 'ödenmedi yapıldı',
        () => repo.deleteOverride(override.id),
      );
    },
    [repo, changeOverride, isIncome],
  );

  const saveContact = useCallback(
    async (contact: Contact) => {
      await repo.saveContact(contact);
      await reload();
    },
    [repo, reload],
  );

  const deleteContact = useCallback(
    async (id: string) => {
      await repo.deleteContact(id);
      await reload();
    },
    [repo, reload],
  );

  const saveSettings = useCallback(
    async (settings: Settings) => {
      await repo.saveSettings(settings);
      await reload();
    },
    [repo, reload],
  );

  /** Bir günün planı (bugünse gecikmişler dahil). */
  const planFor = useCallback(
    (date: ISODate) => dayPlan(state.payments, state.overrides, date, state.today),
    [state.payments, state.overrides, state.today],
  );

  /** Bir aralıktaki tüm kalemler (takvim ekranı için). */
  const rangeFor = useCallback(
    (from: ISODate, to: ISODate) =>
      buildOccurrences(state.payments, state.overrides, from, to, state.today),
    [state.payments, state.overrides, state.today],
  );

  /** Bir günün gelirleri (bugünse alınmamış eskiler dahil). */
  const incomePlanFor = useCallback(
    (date: ISODate) => dayPlan(state.incomes, state.overrides, date, state.today),
    [state.incomes, state.overrides, state.today],
  );

  /** Bir aralıktaki gelirler. */
  const incomeRangeFor = useCallback(
    (from: ISODate, to: ISODate) =>
      buildOccurrences(state.incomes, state.overrides, from, to, state.today),
    [state.incomes, state.overrides, state.today],
  );

  /**
   * Bu cihazda kalmış kayıtları buluta yükler.
   *
   * İlk giriş taşıması yalnızca bulut boşken çalışır — ikinci bir cihazdan
   * girildiğinde oradaki eski kayıtlar ekibin verisinin üzerine yazılmasın
   * diye. Ama kayıtlar bir cihazda mahsur kalabiliyor; bu düğme onları
   * kullanıcı isteyince yukarı taşır. Yalnızca bulutta olmayanlar yüklenir:
   * kayıtlar bütün olarak yazıldığı için cihazdaki eski kopya, öbür cihazda
   * yapılan düzenlemeyi ya da çöpe atmayı geri alırdı. İki kez basmak zarar
   * vermez.
   */
  const uploadDeviceRecords = useCallback(async () => {
    if (mode !== 'cloud') return { payments: 0, incomes: 0, overrides: 0, contacts: 0 };
    const moved = await migrateLocalToCloud(getLocalRepository(), repo);
    await reload();
    return moved;
  }, [mode, repo, reload]);

  const signOut = useCallback(async () => {
    const { signOutCloud } = await import('./services/cloud');
    await signOutCloud();
    setCloudNotice(null);
  }, []);

  return {
    ...state,
    // Oturum kontrolü bitmeden ekran açılmaz: yerel veri bir an görünüp
    // sonra bulut verisiyle değişmesin
    ready: state.ready && sessionChecked,
    repo,
    mode,
    session,
    cloudConfigured: isCloudConfigured(),
    cloudNotice,
    vaultConflict,
    dismissCloudNotice: () => setCloudNotice(null),
    uploadDeviceRecords,
    signOut,
    reminders,
    reload,
    addPayment,
    /** En son işlem; satırı kalkan kayıtlar için şeritte gösterilir. */
    lastUndo: undoStack.at(-1),
    undoFor,
    undo,
    updatePayment,
    trashPayment,
    restorePayment,
    purgePayment,
    addIncome,
    updateIncome,
    trashIncome,
    restoreIncome,
    purgeIncome,
    incomeRangeFor,
    incomePlanFor,
    setOccurrenceStatus,
    clearOccurrenceStatus,
    saveContact,
    deleteContact,
    saveSettings,
    planFor,
    rangeFor,
  };
}

export type Store = ReturnType<typeof useStore>;
