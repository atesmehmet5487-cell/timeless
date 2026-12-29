/**
 * "Bu listeyi şuna yolla" paneli.
 * Günlük / haftalık / aylık dönem seçilir, kişi seçilir; Excel ya da PDF önce
 * kaydedilir, sonra WhatsApp'a gider.
 */
import { useState } from 'react';
import type { EntryKind } from '../domain/category';
import { formatMoneyShort } from '../domain/money';
import { planToDoc } from '../domain/doc';
import { buildReport, buildPeriodReport, type ReportData } from '../domain/report';
import { periodRange } from '../domain/stats';
import type { Contact, Currency, ISODate } from '../domain/types';
import { saveAndSendDocument, type DocumentKind } from '../services/share';
import { platformKind } from '../services/platform';
import type { Store } from '../store';
import { Button, Field, inputClass, Sheet } from './components';

type PeriodKind = 'day' | 'week' | 'month';

export function ShareSheet({
  open,
  store,
  date,
  onClose,
  onResult,
  onManageContacts,
}: {
  open: boolean;
  store: Store;
  date: ISODate;
  onClose: () => void;
  onResult: (message: string) => void;
  onManageContacts: () => void;
}) {
  const [targetDate, setTargetDate] = useState<ISODate>(date);
  const [periodKind, setPeriodKind] = useState<PeriodKind>('day');
  const [contactId, setContactId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [lastDate, setLastDate] = useState(date);

  // Panel yeni bir günle açıldığında o güne odaklan
  if (date !== lastDate) {
    setLastDate(date);
    setTargetDate(date);
  }

  if (!open) return null;

  const range = periodKind !== 'day' ? periodRange(periodKind, targetDate) : null;

  const report = (kind: EntryKind) => {
    const { documentOwner } = store.settings;
    const income = kind === 'income';
    return range
      ? buildPeriodReport(
          income ? store.incomes : store.payments,
          store.overrides,
          range.from,
          range.to,
          range.label,
          store.today,
          documentOwner,
          store.settings,
          kind,
        )
      : buildReport(
          income ? store.incomePlanFor(targetDate) : store.planFor(targetDate),
          store.today,
          documentOwner,
          store.settings,
          kind,
        );
  };
  const income = report('income');
  const expense = report('expense');
  const doc = planToDoc(expense, income);
  const contact = store.contacts.find((c) => c.id === contactId);
  const onAndroid = platformKind() === 'android';

  const PERIOD_OPTIONS: { kind: PeriodKind; label: string }[] = [
    { kind: 'day', label: 'Günlük' },
    { kind: 'week', label: 'Haftalık' },
    { kind: 'month', label: 'Aylık' },
  ];

  const dateLabel =
    periodKind === 'day'
      ? 'Hangi günün planı?'
      : periodKind === 'week'
        ? 'Hangi hafta? (o haftadan bir gün seç)'
        : 'Hangi ay? (o aydan bir gün seç)';

  const periodHeading = range ? range.label : targetDate;

  const send = async (kind: DocumentKind) => {
    setBusy(true);
    try {
      const result = await saveAndSendDocument(kind, doc, contact);
      onResult(result.message);
      if (!result.cancelled) onClose();
    } catch (error) {
      onResult(error instanceof Error ? error.message : 'Gönderilemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Gelir ve ödeme planı" onClose={onClose}>
      {/* Dönem seçici */}
      <div className="mb-4 flex gap-1 rounded-xl bg-surface-2 p-1">
        {PERIOD_OPTIONS.map(({ kind, label }) => (
          <button
            key={kind}
            onClick={() => setPeriodKind(kind)}
            className={`flex-1 rounded-lg py-2 text-sm font-medium transition ${
              periodKind === kind
                ? 'bg-surface text-ink shadow-sm'
                : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Field label={dateLabel}>
        <input
          type="date"
          className={inputClass}
          value={targetDate}
          onChange={(e) => e.target.value && setTargetDate(e.target.value)}
        />
      </Field>

      {/* Belgenin nasıl görüneceği */}
      <div className="mb-4 overflow-hidden rounded-card border border-line">
        <p
          className="px-3 py-2 text-center text-xs font-bold text-black"
          style={{ backgroundColor: '#92d050' }}
        >
          {doc.heading}
        </p>
        <div className="space-y-3 bg-surface-2 px-3 py-2">
          <p className="text-xs text-muted">{periodHeading}</p>
          {income.rows.length + expense.rows.length === 0 && (
            <p className="text-xs text-muted">
              {periodKind === 'day' ? 'Bu güne' : 'Bu döneme'} ait gelir ya da ödeme yok
            </p>
          )}
          <Preview title="Gelirler" left="alınacak" report={income} />
          <Preview title="Ödemeler" left="ödenecek" report={expense} />
        </div>
      </div>

      <ContactField
        contacts={store.contacts}
        value={contactId}
        onChange={setContactId}
        onManage={onManageContacts}
      />

      <SendButtons busy={busy} onSend={(kind) => void send(kind)} />

      <p className="mt-3 text-center text-[11px] leading-relaxed text-muted">
        {onAndroid
          ? 'Dosya önce Belgeler klasörüne kaydedilir, sonra paylaş menüsünden WhatsApp’a gider.'
          : 'Dosya önce kaydedilir, sonra WhatsApp açılır: kişiyi seç, Ctrl+V yap, gönder. Yazı eklenmez.'}
      </p>
    </Sheet>
  );
}

/** Belgedeki tablolardan birinin kısa görünümü; boşsa çizilmez. */
function Preview({
  title,
  left,
  report,
}: {
  title: string;
  /** Toplamın önündeki sözcük: yalnızca bekleyenler toplanır. */
  left: string;
  report: ReportData;
}) {
  const { rows } = report;
  if (rows.length === 0) return null;
  const totals = Object.entries(report.totals).filter(([, v]) => v > 0) as [Currency, number][];
  return (
    <div>
      <p className="flex justify-between gap-2 text-xs font-semibold">
        <span>
          {title} ({rows.length})
        </span>
        <span className="tnum">
          {totals.length > 0 && `${left} `}
          {totals.map(([currency, value]) => formatMoneyShort(value, currency)).join(' · ')}
        </span>
      </p>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-ink-soft">
        {rows.slice(0, 8).map((row, index) => (
          <li key={index} className="flex justify-between gap-2">
            <span className="truncate">
              {row.dateText} · {row.title}
              {row.note && <span className="text-muted"> — {row.note}</span>}
            </span>
            <span className="tnum shrink-0">
              {row.amount === null ? '—' : formatMoneyShort(row.amount, row.currency)}
            </span>
          </li>
        ))}
        {rows.length > 8 && <li>… {rows.length - 8} satır daha</li>}
      </ul>
    </div>
  );
}

/** Önce kaydeden, sonra WhatsApp'a gönderen iki düğme. */
export function SendButtons({
  busy,
  onSend,
}: {
  busy: boolean;
  onSend: (kind: DocumentKind) => void;
}) {
  return (
    <div className="mt-5 space-y-2">
      <Button variant="primary" size="lg" full disabled={busy} onClick={() => onSend('excel')}>
        📊 Excel kaydet ve gönder
      </Button>
      <Button variant="primary" size="lg" full disabled={busy} onClick={() => onSend('pdf')}>
        📄 PDF kaydet ve gönder
      </Button>
    </div>
  );
}

/** "Kime?" seçimi — gönderme panelinde ve günün planında aynı. */
export function ContactField({
  contacts,
  value,
  onChange,
  onManage,
}: {
  contacts: Contact[];
  value: string;
  onChange: (id: string) => void;
  onManage: () => void;
}) {
  return (
    <Field label="Kime?">
      <div className="flex gap-2">
        <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">WhatsApp'ta ben seçeyim</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <Button onClick={onManage}>Kişiler</Button>
      </div>
    </Field>
  );
}

/** Kişi rehberi — WhatsApp gönderimi için isim + telefon. */
export function ContactsSheet({
  open,
  store,
  onClose,
  onResult,
}: {
  open: boolean;
  store: Store;
  onClose: () => void;
  onResult: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  if (!open) return null;

  const add = async () => {
    if (!name.trim() || !phone.trim()) return;
    const contact: Contact = {
      id: crypto.randomUUID(),
      name: name.trim(),
      phone: phone.trim(),
      createdAt: new Date().toISOString(),
    };
    await store.saveContact(contact);
    setName('');
    setPhone('');
    onResult(`${contact.name} eklendi`);
  };

  return (
    <Sheet open title="Kişiler" onClose={onClose}>
      <div className="mb-4 space-y-2">
        {store.contacts.length === 0 && (
          <p className="text-sm text-muted">
            Henüz kişi yok. Sık gönderdiğin kişiyi ekleyince listeyi tek dokunuşla
            ona yollayabilirsin.
          </p>
        )}
        {store.contacts.map((contact) => (
          <div
            key={contact.id}
            className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3 py-2.5"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{contact.name}</p>
              <p className="tnum text-xs text-muted">{contact.phone}</p>
            </div>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                await store.deleteContact(contact.id);
                onResult(`${contact.name} silindi`);
              }}
            >
              Sil
            </Button>
          </div>
        ))}
      </div>

      <div className="border-t border-line pt-4">
        <Field label="Ad">
          <input
            className={inputClass}
            value={name}
            placeholder="Ahmet"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Telefon">
          <input
            className={inputClass}
            value={phone}
            inputMode="tel"
            placeholder="0555 111 22 33"
            onChange={(e) => setPhone(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
        </Field>
        <Button
          variant="primary"
          full
          size="lg"
          disabled={!name.trim() || !phone.trim()}
          onClick={add}
        >
          Kişi ekle
        </Button>
      </div>
    </Sheet>
  );
}

