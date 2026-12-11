// Present only inside the desktop app (desktop/src/preload.ts); undefined in a browser.
export interface DesktopLink {
  kind: 'session' | 'projects';
  id: string;
}

export interface DesktopBridge {
  platform: string;
  serverUrl: string | null;
  savedToken: { token: string; expiresAt: number } | null;
  saveToken: (token: string, expiresAt: number) => void;
  clearToken: () => void;
  onOpenLink: (callback: (link: DesktopLink) => void) => () => void;
  focusWindow: () => void;
}

declare global {
  interface Window {
    laconicDesktop?: DesktopBridge;
  }
}

export function getDesktop(): DesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.laconicDesktop;
}

/** A system notification, only in the desktop app and only while it is in the background. */
export function notifyInBackground(title: string, body: string): void {
  const desktop = getDesktop();
  if (!desktop || document.hasFocus() || typeof Notification === 'undefined') return;
  const note = new Notification(title, { body });
  note.onclick = () => desktop.focusWindow();
}
