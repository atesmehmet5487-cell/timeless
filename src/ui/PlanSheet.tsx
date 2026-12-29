/** Belirlenen saatte ya da saat yanı menüsünden açılan "Bugünün gelir ve ödeme planı". */
import { useState } from 'react';
import * as D from '../domain/date';
import { planToDoc } from '../domain/doc';
import { buildReport } from '../domain/report';
import type { EntryKind } from '../domain/category';
import type { Occurrence } from '../domain/types';
import { saveAndSendDocument, type DocumentKind } from '../services/share';
import type { Store } from '../store';
import { Sheet } from './components';
import { ContactField, SendButtons } from './ShareSheet';
import { PlanLists } from './TodayScreen';

export function PlanSheet({
  store,
  row,
  onClose,
  onResult,
  onManageContacts,
}: {
  store: Store;
  row: (occurrence: Occurrence, kind: EntryKind) => React.ReactNode;
  onClose: () => void;
  onResult: (message: string) => void;
  onManageContacts: () => void;
}) {
  const [contactId, setContactId] = useState('');
  const [busy, setBusy] = useState(false);
  const expenses = store.planFor(store.today);
  const incomes = store.incomePlanFor(store.today);
  const empty = [expenses, incomes].every((p) => p.items.length + p.overdue.length === 0);

  const send = async (kind: DocumentKind) => {
    setBusy(true);
    try {
      const { documentOwner } = store.settings;
      const doc = planToDoc(
        buildReport(expenses, store.today, documentOwner, store.settings),
        buildReport(incomes, store.today, documentOwner, store.settings, 'income'),
      );
      const contact = store.contacts.find((c) => c.id === contactId);
      onResult((await saveAndSendDocument(kind, doc, contact)).message);
    } catch (error) {
      onResult(error instanceof Error ? error.message : 'Gönderilemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Bugünün gelir ve ödeme planı" onClose={onClose}>
      <p className="mb-3 text-sm text-muted">{D.formatLongTR(store.today)}</p>
      <div className="mb-5">
        {empty ? (
          <p className="py-6 text-center text-sm text-muted">Bugün gelir ya da ödeme yok.</p>
        ) : (
          <PlanLists incomes={incomes} expenses={expenses} row={row} />
        )}
      </div>
      {!empty && (
        <div className="pb-5">
          <ContactField
            contacts={store.contacts}
            value={contactId}
            onChange={setContactId}
            onManage={onManageContacts}
          />
          <SendButtons busy={busy} onSend={(kind) => void send(kind)} />
          <p className="mt-3 text-center text-[11px] text-muted">
            Dosya önce kaydedilir, sonra WhatsApp açılır: kişiyi seç, Ctrl+V yap, gönder. Yazı eklenmez.
          </p>
        </div>
      )}
    </Sheet>
  );
}
