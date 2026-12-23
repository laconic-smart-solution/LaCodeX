// Right-side browser preview for links clicked in the desktop app.
import { BrowserWindow, WebContentsView, session, type WebContents } from 'electron';
import { cleanPreviewBounds, cleanPreviewUrl, scalePreviewBounds } from './previewUrl';

const PARTITION = 'laconic-preview';

let view: WebContentsView | null = null;
let host: BrowserWindow | null = null;

export function isPreviewContents(contents: WebContents): boolean {
  return contents.session === session.fromPartition(PARTITION);
}

function sendState(): void {
  if (!host || host.isDestroyed() || !view || view.webContents.isDestroyed()) return;
  const contents = view.webContents;
  host.webContents.send('desktop:preview-state', {
    url: contents.getURL(),
    title: contents.getTitle(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
  });
}

function ensureView(win: BrowserWindow): WebContentsView {
  if (view && !view.webContents.isDestroyed() && host === win) return view;
  closePreview();
  const ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  view = new WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  host = win;
  win.contentView.addChildView(view);
  const contents = view.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    const next = cleanPreviewUrl(url);
    if (next) void contents.loadURL(next);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!cleanPreviewUrl(url)) event.preventDefault();
  });
  contents.on('did-navigate', sendState);
  contents.on('did-navigate-in-page', sendState);
  contents.on('page-title-updated', sendState);
  contents.on('did-finish-load', sendState);
  return view;
}

export function openPreview(win: BrowserWindow, value: unknown): { ok: true } | { ok: false; error: string } {
  const url = cleanPreviewUrl(value);
  if (!url) return { ok: false, error: 'Only http and https links can open in the preview.' };
  const preview = ensureView(win);
  void preview.webContents.loadURL(url);
  return { ok: true };
}

export function setPreviewBounds(value: unknown, zoom = 1): void {
  if (!view || view.webContents.isDestroyed()) return;
  const cleaned = cleanPreviewBounds(value);
  const bounds = cleaned ? cleanPreviewBounds(scalePreviewBounds(cleaned, zoom)) : null;
  if (!bounds || bounds.width < 2 || bounds.height < 2) {
    view.setVisible(false);
    return;
  }
  view.setVisible(true);
  view.setBounds(bounds);
}

export function previewBack(): void {
  if (view && view.webContents.navigationHistory.canGoBack()) view.webContents.navigationHistory.goBack();
}

export function previewForward(): void {
  if (view && view.webContents.navigationHistory.canGoForward()) view.webContents.navigationHistory.goForward();
}

export function previewReload(): void {
  if (view && !view.webContents.isDestroyed()) view.webContents.reload();
}

export function closePreview(): void {
  if (view && host && !host.isDestroyed()) {
    try {
      host.contentView.removeChildView(view);
    } catch {
      // The window may already be closing.
    }
  }
  if (view && !view.webContents.isDestroyed()) view.webContents.close();
  view = null;
  host = null;
}
