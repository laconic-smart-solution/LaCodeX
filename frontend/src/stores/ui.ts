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
  sidebarCollapsed: boolean;
  toasts: ToastItem[];
  sockets: Record<string, SocketConnectionState>;
  serviceBanner: ServiceBannerState | null;

  setTheme: (mode: ThemeMode) => void;
  toggleSidebar: () => void;
  addToast: (toast: Omit<ToastItem, 'id' | 'createdAt' | 'variant'> & { variant?: ToastVariant }) => string;
  dismissToast: (id: string) => void;
  setSocketState: (key: string, state: SocketConnectionState) => void;
  removeSocketState: (key: string) => void;
  setServiceBanner: (banner: ServiceBannerState | null) => void;
}

let toastSeq = 0;

export const useUiStore = create<UiState>((set) => ({
  theme: loadInitialTheme(),
  sidebarCollapsed: false,
  toasts: [],
  sockets: {},
  serviceBanner: null,

  setTheme(mode) {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    applyThemeToDom(mode);
    set({ theme: mode });
  },

  toggleSidebar() {
    set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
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
}));
