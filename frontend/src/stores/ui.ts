import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark' | 'system';

export type ToastVariant = 'default' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  requestId?: string | null;
  variant: ToastVariant;
  createdAt: number;
}

export type SocketConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface ServiceBannerState {
  code: string;
  message: string;
  requestId?: string | null;
}

const THEME_STORAGE_KEY = 'laconic_ui_theme';
const LOCALE_STORAGE_KEY = 'laconic_ui_locale';
const WORKSPACE_MODE_KEY = 'laconic_ui_workspace_mode';

export type WorkspaceMode = 'cloud' | 'local';

function loadWorkspaceMode(): WorkspaceMode {
  if (typeof window === 'undefined') return 'cloud';
  return window.localStorage.getItem(WORKSPACE_MODE_KEY) === 'local' ? 'local' : 'cloud';
}

export type Locale = 'en' | 'zh-CN' | 'zh-TW';

export function loadLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  if (saved === 'en' || saved === 'zh-CN' || saved === 'zh-TW') return saved;
  return 'en';
}
const DOCK_STORAGE_KEY = 'laconic_ui_dock';
export const DOCK_MIN_WIDTH = 320;
export const DOCK_MAX_WIDTH = 1200;

type DockState = { open: boolean; width: number };

function loadDock(): DockState {
  const wide = typeof window === 'undefined' || window.innerWidth >= 1024;
  const fallback = { open: wide, width: 520 };
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = JSON.parse(window.localStorage.getItem(DOCK_STORAGE_KEY) ?? 'null') as {
      open?: unknown;
      width?: unknown;
    } | null;
    return {
      open: typeof saved?.open === 'boolean' ? saved.open : fallback.open,
      width: typeof saved?.width === 'number' ? saved.width : fallback.width,
    };
  } catch {
    return fallback;
  }
}

function saveDock(dock: DockState): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(dock));
  }
}

function loadInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'dark';
}

export function applyThemeToDom(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
}

interface UiState {
  theme: ThemeMode;
  locale: Locale;
  workspaceMode: WorkspaceMode;
  sidebarCollapsed: boolean;
  dock: DockState;
  toasts: ToastItem[];
  sockets: Record<string, SocketConnectionState>;
  serviceBanner: ServiceBannerState | null;
  topUpOpen: boolean;

  setTheme: (mode: ThemeMode) => void;
  setLocale: (locale: Locale) => void;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  toggleSidebar: () => void;
  setDockOpen: (open: boolean) => void;
  setDockWidth: (width: number) => void;
  addToast: (toast: Omit<ToastItem, 'id' | 'createdAt' | 'variant'> & { variant?: ToastVariant }) => string;
  dismissToast: (id: string) => void;
  setSocketState: (key: string, state: SocketConnectionState) => void;
  removeSocketState: (key: string) => void;
  setServiceBanner: (banner: ServiceBannerState | null) => void;
  setTopUpOpen: (open: boolean) => void;
}

let toastSeq = 0;

export const useUiStore = create<UiState>((set) => ({
  theme: loadInitialTheme(),
  locale: loadLocale(),
  workspaceMode: loadWorkspaceMode(),
  sidebarCollapsed: typeof window !== 'undefined' && window.innerWidth < 768,
  dock: loadDock(),
  toasts: [],
  sockets: {},
  serviceBanner: null,
  topUpOpen: false,

  setTheme(mode) {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    applyThemeToDom(mode);
    set({ theme: mode });
  },

  setLocale(locale) {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
    set({ locale });
  },

  setWorkspaceMode(mode) {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(WORKSPACE_MODE_KEY, mode);
    }
    set({ workspaceMode: mode });
  },

  toggleSidebar() {
    set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
  },

  setDockOpen(open) {
    set((s) => {
      const dock = { ...s.dock, open };
      saveDock(dock);
      return { dock };
    });
  },

  setDockWidth(width) {
    set((s) => {
      const dock = {
        ...s.dock,
        width: Math.min(DOCK_MAX_WIDTH, Math.max(DOCK_MIN_WIDTH, Math.round(width))),
      };
      saveDock(dock);
      return { dock };
    });
  },

  addToast(toast) {
    const id = `toast-${++toastSeq}-${Date.now()}`;
    const item: ToastItem = {
      id,
      title: toast.title,
      description: toast.description,
      requestId: toast.requestId,
      variant: toast.variant ?? 'default',
      createdAt: Date.now(),
    };
    set((s) => ({ toasts: [...s.toasts.slice(-4), item] }));
    const duration = item.variant === 'error' ? 7000 : 4500;
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, duration);
    return id;
  },

  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setSocketState(key, state) {
    set((s) => ({ sockets: { ...s.sockets, [key]: state } }));
  },

  removeSocketState(key) {
    set((s) => {
      const next = { ...s.sockets };
      delete next[key];
      return { sockets: next };
    });
  },

  setServiceBanner(banner) {
    set({ serviceBanner: banner });
  },

  setTopUpOpen(open) {
    set({ topUpOpen: open });
  },
}));
