import { describe, expect, it } from 'vitest';
import { incompleteDownload, installerVersion, latestInstaller } from './installers';

describe('installer versions', () => {
  const file = (build: number, suffix: string) => {
    const originalFileName = 'Laconic-AI-Workspace-' + suffix;
    return { originalFileName, relativePath: 'lacodex/desktop/' + build + '/' + originalFileName, size: 123 };
  };

  it('uses the version of the selected file on each platform', () => {
    expect(installerVersion(file(1, '01.00.01-win-x64.exe'))).toBe('01.00.01');
    expect(installerVersion(file(2, '01.01.00-mac-universal.dmg'))).toBe('01.01.00');
    expect(installerVersion(file(3, '02.00.00-linux-x64.AppImage'))).toBe('02.00.00');
    expect(installerVersion(file(4, 'unknown.exe'))).toBeUndefined();
  });

  it('selects the highest build before file format or upload time', () => {
    const older = { ...file(9, '01.00.99-mac-universal.dmg'), modifiedAt: '2026-12-24' };
    const zip = file(10, '01.01.00-mac-universal.zip');
    const dmg = file(10, '01.01.00-mac-universal.dmg');
    expect(latestInstaller([older, zip], ['.dmg', '.zip'])).toBe(zip);
    expect(latestInstaller([older, zip, dmg], ['.dmg', '.zip'])).toBe(dmg);
  });
});

describe('incompleteDownload', () => {
  it('rejects a short installer and accepts the full size', () => {
    expect(incompleteDownload(100, 247248167)).toBe(true);
    expect(incompleteDownload(247248167, 247248167)).toBe(false);
    expect(incompleteDownload(10, 0)).toBe(false);
  });
});
