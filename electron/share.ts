/**
 * Belgeyi WhatsApp'a dosya olarak hazırlar: dosya panoya kopyalanır, WhatsApp
 * açılır; kullanıcı sohbeti seçip Ctrl+V ile yapıştırır. Yazı eklenmez.
 *
 * WhatsApp dışarıdan dosya alan bir adres sunmuyor; Electron da panoya dosya
 * koyamıyor. Kopyalamayı bu yüzden Windows'un kendi komutu yapar.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Dosya adı ekrandan gelir; klasör dışına yazılamasın. */
export function safeFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '').trim();
  return clean || 'belge';
}

/**
 * Açılacak WhatsApp adresi. Program kuruluysa doğrudan o, yoksa tarayıcı.
 * Numara verilmezse sohbet listesi gelir.
 */
export function whatsappTarget(phone: string | null, installed: boolean): string {
  const digits = phone?.replace(/\D/g, '');
  if (installed) return digits ? `whatsapp://send?phone=${digits}` : 'whatsapp://';
  return digits ? `https://web.whatsapp.com/send?phone=${digits}` : 'https://web.whatsapp.com/';
}

/** Dosyayı, Gezgin'de "Kopyala" denmiş gibi panoya koyar. */
export function copyFile(file: string): Promise<void> {
  const shell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  return new Promise((resolve, reject) => {
    execFile(
      shell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:TIMELESS_BELGE",
      ],
      // Yol komutun içine yazılmaz; adındaki tırnak vb. sorun çıkarmasın
      { windowsHide: true, timeout: 15_000, env: { ...process.env, TIMELESS_BELGE: file } },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}

export async function copyDocument(folder: string, name: string, data: Uint8Array): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, safeFileName(name));
  writeFileSync(file, data);
  await copyFile(file);
}
