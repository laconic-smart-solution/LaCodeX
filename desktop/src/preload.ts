// The only bridge between the web page and the computer. Keep it small.
// Sandboxed preloads cannot import local files, so the channel names are spelled out.
import { contextBridge, ipcRenderer } from 'electron';

const initial = ipcRenderer.sendSync('desktop:init') as {
  serverUrl: string | null;
  token: { token: string; expiresAt: number } | null;
};

contextBridge.exposeInMainWorld('laconicDesktop', {
  platform: process.platform,
  serverUrl: initial.serverUrl,
  savedToken: initial.token,
  saveToken: (token: string, expiresAt: number) =>
    ipcRenderer.send('desktop:save-token', { token, expiresAt }),
  clearToken: () => ipcRenderer.send('desktop:clear-token'),
  /** Called for laconic:// links, including one that started the app. */
  onOpenLink: (callback: (link: { kind: string; id: string }) => void) => {
    const listener = (_event: unknown, link: { kind: string; id: string }) => callback(link);
    ipcRenderer.on('desktop:open-link', listener);
    ipcRenderer.send('desktop:ready-for-links');
    return () => ipcRenderer.removeListener('desktop:open-link', listener);
  },
  focusWindow: () => ipcRenderer.send('desktop:focus'),
  setServer: (value: string, allowPlainText: boolean) =>
    ipcRenderer.invoke('desktop:set-server', value, allowPlainText),
});
