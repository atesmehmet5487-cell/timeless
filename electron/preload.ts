/**
 * Renderer ile main process arasındaki tek köprü.
 * Node API'leri sayfaya açılmaz; yalnızca buradaki işlevler görünür.
 */
import { contextBridge, ipcRenderer } from 'electron';

/** Main process'ten gelen haberi dinler; bırakma işlevini döndürür. */
function listen(channel: string, run: (value: unknown) => void): () => void {
  const handler = (_event: unknown, value: unknown) => run(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api = {
  db: {
    read: () => ipcRenderer.invoke('db:read'),
    write: (data: unknown) => ipcRenderer.invoke('db:write', data),
    patch: (patch: unknown) => ipcRenderer.invoke('db:patch', patch),
  },
  notify: {
    scheduleReminders: (reminders: unknown[]) => ipcRenderer.invoke('notify:schedule', reminders),
    cancelReminders: () => ipcRenderer.invoke('notify:cancel'),
    notifyNow: (title: string, body: string) => ipcRenderer.invoke('notify:now', title, body),
  },
  window: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggleMaximize'),
    close: () => ipcRenderer.invoke('win:close'),
    isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  },
  license: {
    status: () => ipcRenderer.invoke('license:status'),
    activate: (key: string) => ipcRenderer.invoke('license:activate', key),
  },
  desktop: {
    ready: () => ipcRenderer.invoke('desktop:ready'),
    show: () => ipcRenderer.invoke('desktop:show'),
    quit: () => ipcRenderer.invoke('desktop:quit'),
    getAutoStart: () => ipcRenderer.invoke('desktop:getAutoStart'),
    setAutoStart: (enabled: boolean) => ipcRenderer.invoke('desktop:setAutoStart', enabled),
    onHide: (run: () => void) => listen('desktop:hide', () => run()),
    onPlan: (run: (auto: boolean) => void) => listen('desktop:plan', (auto) => run(auto === true)),
  },
  share: {
    saveAndSend: (name: string, data: Uint8Array, phone: string | null) =>
      ipcRenderer.invoke('share:saveAndSend', name, data, phone),
  },
  shell: {
    openPath: (path: string) => ipcRenderer.invoke('app:openPath', path),
    showItemInFolder: (path: string) => ipcRenderer.invoke('app:showItemInFolder', path),
  },
};

contextBridge.exposeInMainWorld('timeless', api);

export type TimelessApi = typeof api;
