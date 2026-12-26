import { create } from 'zustand';
import { getDesktop } from '@/platform/desktop';

export type TranscriptWidth = 'narrow' | 'wide';
export type MotionPref = 'system' | 'reduced';
export type ContrastPref = 'system' | 'more';
export type InterfaceFont = 'default' | 'system';

export interface AppSettings {
  transcriptWidth: TranscriptWidth;
  zoom: number;
  motion: MotionPref;
  contrast: ContrastPref;
  interfaceFont: InterfaceFont;
  codeFontSize: number;
  scrollToBottomOnSend: boolean;
  confirmModelSwitch: boolean;
}

const KEY = 'laconic_app_settings';

const DEFAULTS: AppSettings = {
  transcriptWidth: 'narrow',
  zoom: 100,
  motion: 'system',
  contrast: 'system',
  interfaceFont: 'default',
  codeFontSize: 13,
  scrollToBottomOnSend: true,
  confirmModelSwitch: true,
};

function load(): AppSettings {
  if (typeof window === 'undefined') return DEFAULTS;
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<AppSettings>;
    return {
      transcriptWidth: raw.transcriptWidth === 'wide' ? 'wide' : 'narrow',
      zoom: typeof raw.zoom === 'number' ? Math.min(150, Math.max(80, Math.round(raw.zoom))) : 100,
      motion: raw.motion === 'reduced' ? 'reduced' : 'system',
      contrast: raw.contrast === 'more' ? 'more' : 'system',
      interfaceFont: raw.interfaceFont === 'system' ? 'system' : 'default',
      codeFontSize: typeof raw.codeFontSize === 'number' ? Math.min(20, Math.max(11, Math.round(raw.codeFontSize))) : 13,
      scrollToBottomOnSend: raw.scrollToBottomOnSend !== false,
      confirmModelSwitch: raw.confirmModelSwitch !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

export function applyAppSettings(settings: AppSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--transcript-max', settings.transcriptWidth === 'wide' ? '64rem' : '48rem');
  root.style.zoom = `${settings.zoom}%`;
  root.classList.toggle('reduce-motion', settings.motion === 'reduced');
  root.classList.toggle('more-contrast', settings.contrast === 'more');
  root.style.setProperty(
    '--font-sans',
    settings.interfaceFont === 'system'
      ? 'ui-sans-serif, system-ui, "Segoe UI", sans-serif'
      : '"Inter Variable", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif',
  );
  void getDesktop()?.settings?.setZoom(settings.zoom);
}

interface SettingsState extends AppSettings {
  update: (patch: Partial<AppSettings>) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...load(),
  update(patch) {
    const next = { ...get(), ...patch };
    const saved: AppSettings = {
      transcriptWidth: next.transcriptWidth,
      zoom: next.zoom,
      motion: next.motion,
      contrast: next.contrast,
      interfaceFont: next.interfaceFont,
      codeFontSize: next.codeFontSize,
      scrollToBottomOnSend: next.scrollToBottomOnSend,
      confirmModelSwitch: next.confirmModelSwitch,
    };
    window.localStorage.setItem(KEY, JSON.stringify(saved));
    applyAppSettings(saved);
    set(saved);
  },
}));
