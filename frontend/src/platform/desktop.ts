// Present only inside the desktop app (desktop/src/preload.ts); undefined in a browser.
export interface DesktopLink {
  kind: 'session' | 'projects';
  id: string;
}

export interface PcRequestFrame {
  request_id: string;
  op: string;
  args: Record<string, unknown>;
  timeout_seconds: number;
}

/** Folders on this computer that Claude may ask to use; the app asks before each use. */
export interface DesktopPc {
  request: (value: {
    sessionId: string;
    op: string;
    args: Record<string, unknown>;
    timeoutSeconds: number;
  }) => Promise<{ ok: true; result: string } | { ok: false; error: string }>;
  folders: () => Promise<string[]>;
  addFolder: () => Promise<string[]>;
  removeFolder: (folder: string) => Promise<string[]>;
}

export interface DesktopBridge {
  /** Missing in desktop app 0.1. */
  pc?: DesktopPc;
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
