/**
 * Belgeleri (gelir ve ödeme planı, gelir/gider tabloları) dışarı çıkarma: PDF ve Excel.
 *
 * Android: dosya Belgeler klasörüne yazılır ve sistem paylaş menüsüyle
 *   WhatsApp'a dosya olarak gider.
 * Windows: dosya kaydedilir ve kopyalanır, WhatsApp açılır, kullanıcı yapıştırır.
 *   Yazı eklenmez.
 * Tarayıcı: dosya indirilir, WhatsApp açılır; kullanıcı dosyayı sohbete sürükler.
 */
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { normalizePhone, whatsappUrl } from '../domain/phone';
import type { DocTable } from '../domain/doc';
import type { Contact } from '../domain/types';
import { shareBridge } from './desktop';
import { platformKind } from './platform';

export interface ShareResult {
  /** Kullanıcıya gösterilecek sonuç mesajı. */
  message: string;
  /** Kaydedilen dosyanın yolu (varsa). */
  path?: string;
  /** Kullanıcı kaydetme penceresini kapattı. */
  cancelled?: boolean;
}

export type DocumentKind = 'pdf' | 'excel';

/**
 * pdfmake ve exceljs birlikte birkaç MB tutuyor. Açılışta yüklenmesinler diye
 * yalnızca belge üretilirken içeri alınırlar.
 */
const loadPdf = () => import('./pdf');
const loadExcel = () => import('./excel');

interface GeneratedDocument {
  fileName: string;
  blob(): Promise<Blob>;
  base64(): Promise<string>;
}

async function makeDocument(kind: DocumentKind, doc: DocTable): Promise<GeneratedDocument> {
  if (kind === 'excel') {
    const { createExcelBase64, createExcelBlob, excelFileName } = await loadExcel();
    return {
      fileName: excelFileName(doc),
      blob: () => createExcelBlob(doc),
      base64: () => createExcelBase64(doc),
    };
  }
  const { createPdfBase64, createPdfBlob, pdfFileName } = await loadPdf();
  return {
    fileName: pdfFileName(doc),
    blob: () => createPdfBlob(doc),
    base64: () => createPdfBase64(doc),
  };
}

function openExternal(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Blob URL'i hemen serbest bırakmak indirmeyi kesebiliyor
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const KIND_LABELS: Record<DocumentKind, string> = { pdf: 'PDF', excel: 'Excel' };

/** Telefonda Belgeler klasörüne yazar; dosyanın adresini ve adını verir. */
async function writeToDocuments(generated: GeneratedDocument) {
  const data = await generated.base64();
  const write = async (name: string) => {
    const { uri } = await Filesystem.writeFile({
      path: name,
      data,
      directory: Directory.Documents,
      recursive: true,
    });
    return { uri, name };
  };
  try {
    return await write(generated.fileName);
  } catch {
    // Uygulama silinip yeniden kurulduysa Android eski dosyanın üzerine yazdırmaz
    return write(generated.fileName.replace(/(\.\w+)$/, `-${Date.now()}$1`));
  }
}

/**
 * Telefonda kaydeder ve paylaş menüsünü açar. Yazı ya da başlık verilmez:
 * WhatsApp'a yalnızca dosya gider.
 */
async function saveAndShareOnPhone(generated: GeneratedDocument): Promise<ShareResult> {
  const { uri, name } = await writeToDocuments(generated);
  const saved = `Belgeler klasörüne kaydedildi: ${name}`;
  try {
    await Share.share({ url: uri, dialogTitle: 'Nereye gönderilsin?' });
  } catch {
    // Paylaş menüsü kapatıldı; dosya yine de kayıtlı
    return { message: `${saved} — gönderilmedi`, path: uri };
  }
  return { message: saved, path: uri };
}

/**
 * Belgeyi önce kaydeder, sonra WhatsApp'a yalnızca dosya olarak gönderir.
 * Kişi verilmezse kime gideceği WhatsApp'ın kendi listesinden seçilir.
 */
export async function saveAndSendDocument(
  kind: DocumentKind,
  doc: DocTable,
  contact?: Contact,
): Promise<ShareResult> {
  const generated = await makeDocument(kind, doc);
  if (platformKind() === 'android') return saveAndShareOnPhone(generated);

  const label = KIND_LABELS[kind];
  const bridge = shareBridge();
  if (bridge) {
    const data = new Uint8Array(await (await generated.blob()).arrayBuffer());
    const phone = contact ? normalizePhone(contact.phone) : null;
    const { status, name } = await bridge.saveAndSend(generated.fileName, data, phone);
    if (status === 'cancelled') return { message: 'Kaydedilmedi, gönderilmedi', cancelled: true };
    if (status === 'not-saved') {
      throw new Error(`${name} kaydedilemedi. Dosya açıksa kapatıp yeniden dene.`);
    }
    if (status === 'not-copied') {
      return { message: `${label} kaydedildi — açılan klasörden dosyayı WhatsApp sohbetine sürükle` };
    }
    return {
      message: contact
        ? `${label} kaydedildi — ${contact.name} sohbetinde Ctrl+V yap, gönder`
        : `${label} kaydedildi — WhatsApp'ta kişiyi seç, Ctrl+V yap, gönder`,
    };
  }

  downloadBlob(await generated.blob(), generated.fileName);
  openExternal(whatsappUrl(contact));
  return {
    message: contact
      ? `${label} indirildi, ${contact.name} ile WhatsApp açıldı — dosyayı sohbete sürükle`
      : `${label} indirildi ve WhatsApp açıldı — dosyayı sohbete sürükle`,
    path: generated.fileName,
  };
}

/**
 * Gelir/Gider sayfasının tabloları: telefonda kaydedilip paylaş menüsü açılır,
 * masaüstünde yalnızca indirilir.
 */
export async function sendDocument(kind: DocumentKind, doc: DocTable): Promise<ShareResult> {
  const generated = await makeDocument(kind, doc);
  if (platformKind() === 'android') return saveAndShareOnPhone(generated);

  downloadBlob(await generated.blob(), generated.fileName);
  return {
    message: `${KIND_LABELS[kind]} indirildi: ${generated.fileName}`,
    path: generated.fileName,
  };
}

/** Yalnızca kaydeder; paylaşma menüsü ya da WhatsApp açılmaz (şifre listesi). */
export async function saveDocument(kind: DocumentKind, doc: DocTable): Promise<ShareResult> {
  const generated = await makeDocument(kind, doc);
  if (platformKind() === 'android') {
    const { uri, name } = await writeToDocuments(generated);
    return { message: `Belgeler klasörüne kaydedildi: ${name}`, path: uri };
  }
  // Masaüstünde yeri soran pencere açılır; kullanıcı orada vazgeçebilir
  downloadBlob(await generated.blob(), generated.fileName);
  return { message: `${KIND_LABELS[kind]} hazır: ${generated.fileName}`, path: generated.fileName };
}
