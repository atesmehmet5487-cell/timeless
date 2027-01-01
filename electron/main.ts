/**
 * Windows kabuğu: pencere, tepsi simgesi ve arka plan bildirim zamanlayıcısı.
 *
 * Pencere kapatıldığında uygulama çıkmaz, tepside çalışmaya devam eder —
 * hatırlatmaların düşmesi buna bağlı.
 */
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
} from 'electron';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { License, machineCode } from './license';
import { copyFile, safeFileName, whatsappTarget } from './share';
import { isHiddenStart, loginItem, PlanClock } from './startup';
import { read, update, write, type Database } from './store';

/**
 * Paketlenmiş sürümde konsol görünmediği için günlük dosyaya yazılır:
 * %APPDATA%/timeless/timeless.log
 */
function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}
`;
  try {
    appendFileSync(join(app.getPath('userData'), 'timeless.log'), line);
  } catch {
    /* günlük yazılamadıysa sessiz geç */
  }
  if (!app.isPackaged) console.log(message.trim());
}

/** Renderer'dan gelen, gösterilmeyi bekleyen hatırlatma. */
interface Reminder {
  id: string;
  kind: string;
  date: string;
  time: string;
  title: string;
  body: string;
}

const isDev = !app.isPackaged;
/** Bilgisayar açılışında: pencere açılmaz, yalnızca saat yanındaki simge gelir. */
const startHidden = isHiddenStart(process.argv);
const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5173';

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** Ekran veriyi okudu mu? Günün planı ondan önce istenmez. */
let rendererReady = false;
let planClock: PlanClock | null = null;

/** Bekleyen hatırlatmalar ve daha önce gösterilenler. */
let reminders: Reminder[] = [];
const shown = new Set<string>();

function reminderTime(reminder: Reminder): number {
  const [year, month, day] = reminder.date.split('-').map(Number);
  const [hour, minute] = reminder.time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function showNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return;
  if (isDev) console.log(`[timeless] bildirim: ${title}`);
  const notification = new Notification({ title, body, silent: false });
  notification.on('click', () => showWindow());
  notification.show();
}

/**
 * Her yarım dakikada bir zamanı gelenleri gösterir.
 * setTimeout yerine tarama kullanılıyor: uzun beklemelerde (25 günü aşan
 * setTimeout sınırı) ve bilgisayar uykudan döndüğünde güvenilir olan bu.
 */
function tick(): void {
  const now = Date.now();
  for (const reminder of reminders) {
    if (shown.has(reminder.id)) continue;
    const at = reminderTime(reminder);
    // Çok eskiyse (ör. bilgisayar kapalıydı) rahatsız etme, sadece işaretle
    if (at > now) continue;
    shown.add(reminder.id);
    if (now - at < 6 * 60 * 60 * 1000) showNotification(reminder.title, reminder.body);
  }
  updateTray();
  if (rendererReady && getPlanClock().due(read().settings, new Date())) {
    win?.webContents.send('desktop:plan', true);
  }
}

/** Planın en son gösterildiği gün diskte durur: yeniden başlatınca tekrar çıkmasın. */
function getPlanClock(): PlanClock {
  if (!planClock) {
    const file = join(app.getPath('userData'), 'plan.json');
    let last: string | null = null;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { day?: unknown };
      if (typeof saved.day === 'string') last = saved.day;
    } catch {
      /* ilk kez */
    }
    planClock = new PlanClock(last, (day) => {
      try {
        writeFileSync(file, JSON.stringify({ day }), 'utf8');
      } catch (error) {
        log(`plan günü yazılamadı: ${String(error)}`);
      }
    });
  }
  return planClock;
}

function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function updateTray(): void {
  if (!tray) return;
  const today = todayISO();
  const todayCount = reminders.filter((r) => r.date === today && !shown.has(r.id)).length;
  tray.setToolTip(
    todayCount > 0
      ? `Timeless — bugün ${todayCount} hatırlatma bekliyor`
      : 'Timeless — ödeme asistanı',
  );
}

function showWindow(): void {
  if (!win) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * Pencereyi gizler. Önce ekrana haber verilir ki PIN kilidi pencere görünürken
 * çizilsin; yoksa yeniden açılışta liste bir an görünürdü.
 */
function hideWindow(): void {
  win?.webContents.send('desktop:hide');
  setTimeout(() => win?.hide(), 80);
}

function getAutoStart(): boolean {
  return app.getLoginItemSettings(loginItem(process.env, process.execPath)).openAtLogin;
}

function setAutoStart(enabled: boolean): boolean {
  // Geliştirme sürümü kendini Windows başlangıcına yazmasın
  if (!isDev) {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      ...loginItem(process.env, process.execPath),
    });
  }
  buildTrayMenu();
  return getAutoStart();
}

function createTray(): void {
  // electron/assets.mjs üretir; yoksa boş simgeyle devam
  const icon = nativeImage.createFromPath(join(__dirname, 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  buildTrayMenu();
  tray.on('click', showWindow);
  updateTray();
}

function buildTrayMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Timeless’ı aç', click: showWindow },
      {
        label: 'Bugünün gelir ve ödeme planı',
        click: () => {
          showWindow();
          win?.webContents.send('desktop:plan', false);
        },
      },
      { type: 'separator' },
      {
        label: 'Windows ile birlikte başlat',
        type: 'checkbox',
        checked: getAutoStart(),
        click: (item) => setAutoStart(item.checked),
      },
      { type: 'separator' },
      {
        label: 'Çıkış',
        click: quit,
      },
    ]),
  );
}

function quit(): void {
  quitting = true;
  app.quit();
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    // Windows'un beyaz başlık çubuğu yerine uygulamanın kendi çubuğu
    frame: false,
    title: 'Timeless — Ödeme Asistanı',
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const indexPath = join(__dirname, '../dist/index.html');
  log(`pencere kuruldu — ${isDev ? DEV_URL : indexPath}`);

  win.webContents.on('did-fail-load', (_e, code, description, url) => {
    log(`YÜKLENEMEDİ (${code}) ${description} — ${url}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    log(`RENDERER ÇÖKTÜ: ${details.reason}`);
  });
  win.once('ready-to-show', () => {
    log(`pencere hazır${startHidden ? ' — arka planda' : ''}`);
    if (!startHidden) win?.show();
  });

  if (isDev) void win.loadURL(DEV_URL).catch((error) => log(`loadURL hatası: ${String(error)}`));
  else void win.loadFile(indexPath).catch((error) => log(`loadFile hatası: ${String(error)}`));

  // Pencereyi kapatmak uygulamayı kapatmaz — zamanlayıcı tepside sürer
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    hideWindow();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
}

/* ---------------------------- Lisans ---------------------------- */

/** Windows'un kurulumda verdiği değişmez kimlik; okunamazsa bilgisayar adı. */
function machineSeed(): string {
  try {
    const out = execFileSync(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 },
    );
    const guid = /REG_SZ\s+(\S+)/.exec(out)?.[1];
    if (guid) return guid;
  } catch (error) {
    log(`bilgisayar kimliği okunamadı: ${String(error)}`);
  }
  return hostname();
}

let license: License | null = null;

function getLicense(): License {
  license ??= new License({
    machine: machineCode(machineSeed()),
    files: [
      join(app.getPath('userData'), 'lisans.json'),
      join(process.env.LOCALAPPDATA ?? homedir(), 'TimelessLisans', 'durum.json'),
    ],
  });
  return license;
}

/* ----------------------------- IPC ----------------------------- */

function registerIpc(): void {
  ipcMain.handle('db:read', () => read());
  ipcMain.handle('db:write', (_event, data: Database) => {
    write(data);
    return true;
  });
  ipcMain.handle('db:patch', (_event, patch: Partial<Database>) => {
    return update((data) => Object.assign(data, patch));
  });

  ipcMain.handle('notify:schedule', (_event, list: Reminder[]) => {
    // Önce mevcut listeyi işle: yeni liste geçmiş hatırlatmaları içermediği
    // için, tam o anda zamanı gelmiş bir bildirim aradan kaybolabilirdi.
    tick();
    reminders = Array.isArray(list) ? list : [];
    if (isDev) console.log(`[timeless] ${reminders.length} hatırlatma zamanlandı`);
    // `shown` bilerek temizlenmiyor: aynı bildirim yeniden zamanlansa bile
    // ikinci kez çıkmamalı.
    tick();
    return true;
  });
  ipcMain.handle('notify:cancel', () => {
    reminders = [];
    updateTray();
    return true;
  });
  ipcMain.handle('notify:now', (_event, title: string, body: string) => {
    showNotification(title, body);
    return true;
  });
  ipcMain.handle('license:status', () => getLicense().status());
  ipcMain.handle('license:activate', (_event, key: unknown) => getLicense().activate(String(key)));

  // Kendi başlık çubuğumuzun düğmeleri
  ipcMain.handle('win:minimize', () => {
    win?.minimize();
    return true;
  });
  ipcMain.handle('win:toggleMaximize', () => {
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('win:close', () => {
    // Kapatmak uygulamayı sonlandırmaz; tepside çalışmaya devam eder
    hideWindow();
    return true;
  });
  ipcMain.handle('win:isMaximized', () => win?.isMaximized() ?? false);

  ipcMain.handle('desktop:ready', () => {
    rendererReady = true;
    tick();
    return true;
  });
  ipcMain.handle('desktop:show', () => {
    // Windows arka plandaki programın öne geçmesini engelleyebiliyor
    win?.setAlwaysOnTop(true);
    showWindow();
    win?.setAlwaysOnTop(false);
    return true;
  });
  ipcMain.handle('desktop:quit', () => {
    // Yanıt pencere kapanmadan ekrana ulaşsın
    setImmediate(quit);
  });
  ipcMain.handle('desktop:getAutoStart', () => getAutoStart());
  ipcMain.handle('desktop:setAutoStart', (_event, enabled: unknown) =>
    setAutoStart(enabled === true),
  );

  /** Belgelerin son kaydedildiği klasör; ilk seferde Belgeler. */
  let saveFolder = app.getPath('documents');

  ipcMain.handle(
    'share:saveAndSend',
    async (_event, name: unknown, data: unknown, phone: unknown) => {
      if (!(data instanceof Uint8Array)) throw new Error('belge okunamadı');
      const fileName = safeFileName(String(name));
      const options = {
        title: 'Belgeyi kaydet',
        defaultPath: join(saveFolder, fileName),
        filters: [
          fileName.endsWith('.pdf')
            ? { name: 'PDF', extensions: ['pdf'] }
            : { name: 'Excel', extensions: ['xlsx'] },
        ],
      };
      const choice = await (win
        ? dialog.showSaveDialog(win, options)
        : dialog.showSaveDialog(options));
      if (choice.canceled || !choice.filePath) return { status: 'cancelled' };
      const file = choice.filePath;
      try {
        writeFileSync(file, data);
      } catch (error) {
        // En sık sebep: aynı adlı dosya Excel'de açık
        log(`belge kaydedilemedi: ${String(error)}`);
        return { status: 'not-saved', name: basename(file) };
      }
      saveFolder = dirname(file);

      let copied = true;
      try {
        await copyFile(file);
      } catch (error) {
        log(`belge kopyalanamadı: ${String(error)}`);
        copied = false;
        // Kullanıcı dosyayı buradan sohbete sürükleyebilsin
        shell.showItemInFolder(file);
      }
      const installed = app.getApplicationNameForProtocol('whatsapp://') !== '';
      await shell.openExternal(whatsappTarget(phone ? String(phone) : null, installed));
      return { status: copied ? 'ready' : 'not-copied', name: basename(file) };
    },
  );

  ipcMain.handle('app:openPath', (_event, path: string) => shell.openPath(path));
  ipcMain.handle('app:showItemInFolder', (_event, path: string) => {
    shell.showItemInFolder(path);
    return true;
  });
}

/* ---------------------------- Yaşam döngüsü ---------------------------- */

const single = app.requestSingleInstanceLock();
if (!single) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  process.on('uncaughtException', (error) => log(`YAKALANMAYAN HATA: ${String(error)}`));

  void app.whenReady().then(() => {
    log(`uygulama hazır — paketli: ${app.isPackaged}`);
    // Geliştirme sürümü ayrı kimlik kullanır: yoksa Electron'un Başlat menüsüne
    // koyduğu kısayol, kurulu programın görev çubuğu simgesini bozuyor
    app.setAppUserModelId(isDev ? 'com.timeless.app.dev' : 'com.timeless.app');
    registerIpc();
    createWindow();
    createTray();
    setInterval(tick, 30_000);
  });

  app.on('window-all-closed', () => {
    // Tepside kalmaya devam: bildirimler pencere kapalıyken de çıkmalı
  });

  app.on('activate', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
}
