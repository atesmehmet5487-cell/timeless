/** Belirlenen saatte ya da saat yanı menüsünden açılan "Bugünün ödeme planı". */
import { useState } from 'react';
import * as D from '../domain/date';
import { planToDoc } from '../domain/doc';
import { buildReport } from '../domain/report';
import { totalsByCurrency } from '../domain/stats';
import type { Occurrence } from '../domain/types';
import { shareDocument, type DocumentKind } from '../services/share';
import type { Store } from '../store';
import { Button, Sheet } from './components';
import { TotalsBox } from './DateRange';
import { ContactField } from './ShareSheet';

export function PlanSheet({
  store,
  row,
  onClose,
  onResult,
  onManageContacts,
}: {
  store: Store;
  row: (occurrence: Occurrence) => React.ReactNode;
  onClose: () => void;
  onResult: (message: string) => void;
  onManageContacts: () => void;
}) {
  const [contactId, setContactId] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = store.planFor(store.today);
  const all = [...plan.overdue, ...plan.items];

  const send = async (kind: DocumentKind) => {
    setBusy(true);
    try {
      const { documentOwner } = store.settings;
      const doc = planToDoc(buildReport(plan, store.today, documentOwner, store.settings));
      const contact = store.contacts.find((c) => c.id === contactId);
      onResult((await shareDocument(kind, doc, contact)).message);
    } catch (error) {
      onResult(error instanceof Error ? error.message : 'Gönderilemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open title="Bugünün ödeme planı" onClose={onClose}>
      <p className="mb-3 text-sm text-muted">{D.formatLongTR(store.today)}</p>
      <div className="mb-4 space-y-2">
        {all.map(row)}
        {all.length === 0 && (
          <p className="py-6 text-center text-sm text-muted">Bugün ödeme yok.</p>
        )}
      </div>
      {all.length > 0 && (
        <div className="pb-5">
          <TotalsBox label={`Toplam (${all.length} ödeme)`} totals={totalsByCurrency(all)} split />
          <div className="mt-4">
            <ContactField
              contacts={store.contacts}
              value={contactId}
              onChange={setContactId}
              onManage={onManageContacts}
            />
          </div>
          <div className="flex gap-2">
            <Button variant="primary" size="lg" full disabled={busy} onClick={() => void send('pdf')}>
              📄 PDF gönder
            </Button>
            <Button
              variant="primary"
              size="lg"
              full
              disabled={busy}
              onClick={() => void send('excel')}
            >
              📊 Excel gönder
            </Button>
          </div>
          <p className="mt-3 text-center text-[11px] text-muted">
            Dosya kopyalanır ve WhatsApp açılır: kişiyi seç, Ctrl+V yap, gönder. Yazı eklenmez.
          </p>
        </div>
      )}
    </Sheet>
  );
}
