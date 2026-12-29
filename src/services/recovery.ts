/**
 * Kasa şifresi unutulunca mail ile kurtarma.
 *
 * Kasa anahtarının bir kopyası `recovery/<hesap>` belgesinde durur. Güvenlik
 * kuralı bu belgeyi yalnızca son 5 dakikada hesap şifresiyle girmiş olana
 * okutur; açık kalmış bir oturum yetmez. Hesap şifresini yenileme maili
 * Firebase'in kendi hizmetidir, ayrı sunucu gerekmez.
 */
import { doc, getDocFromServer, runTransaction } from 'firebase/firestore';
import { cloudAuth, cloudDb, currentTeamId, sendResetMail, signIn } from './cloud';

export { sendResetMail };

interface RecoveryRecord {
  vaultId: string;
  key: string;
  updatedAt: string;
}

const recoveryRef = () => doc(cloudDb(), 'recovery', currentTeamId());

function explain(error: unknown): Error {
  const code = (error as { code?: string }).code;
  if (code === 'permission-denied') {
    return new Error(
      'Buluttan izin gelmedi. Firebase panelinde yeni güvenlik kuralları yayınlanmamış olabilir.',
    );
  }
  if (code === 'unavailable') return new Error('Bu işlem için internet bağlantısı gerekiyor.');
  return error instanceof Error ? error : new Error('İşlem yapılamadı.');
}

// Yazmalar işlem (transaction) içinde: internet yoksa sıraya girip beklemek
// yerine hata verir, kullanıcı kurtarmanın açıldığını sanmaz.

export async function saveRecoveryKey(vaultId: string, key: string): Promise<void> {
  const record: RecoveryRecord = { vaultId, key, updatedAt: new Date().toISOString() };
  try {
    await runTransaction(cloudDb(), async (tx) => {
      tx.set(recoveryRef(), record);
    });
  } catch (error) {
    throw explain(error);
  }
}

export async function deleteRecoveryKey(): Promise<void> {
  try {
    await runTransaction(cloudDb(), async (tx) => {
      tx.delete(recoveryRef());
    });
  } catch (error) {
    throw explain(error);
  }
}

/** Hesap şifresiyle yeniden girer ve kasanın anahtarını getirir. */
export async function readRecoveryKey(vaultId: string, accountPassword: string): Promise<string> {
  const email = cloudAuth().currentUser?.email;
  if (!email) throw new Error('Önce Ayarlar’dan bulut hesabına gir.');
  await signIn(email, accountPassword);
  let record: RecoveryRecord | undefined;
  try {
    record = (await getDocFromServer(recoveryRef())).data() as RecoveryRecord | undefined;
  } catch (error) {
    throw explain(error);
  }
  if (record?.vaultId !== vaultId) {
    throw new Error('Bu kasa için buluta kaydedilmiş bir kurtarma anahtarı yok.');
  }
  return record.key;
}
