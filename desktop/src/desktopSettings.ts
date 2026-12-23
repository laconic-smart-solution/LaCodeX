import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export interface DesktopSettings {
  runOnStartup: boolean;
  keepInTray: boolean;
}

const DEFAULTS: DesktopSettings = { runOnStartup: false, keepInTray: true };

function file(): string {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

export function loadDesktopSettings(): DesktopSettings {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<DesktopSettings>;
    return {
      runOnStartup: raw.runOnStartup === true,
      keepInTray: raw.keepInTray !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveDesktopSettings(patch: Partial<DesktopSettings>): DesktopSettings {
  const next = { ...loadDesktopSettings(), ...patch };
  fs.writeFileSync(file(), JSON.stringify(next));
  app.setLoginItemSettings({ openAtLogin: next.runOnStartup });
  return next;
}
