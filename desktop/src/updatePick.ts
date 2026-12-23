export interface InstallerFile {
  originalFileName: string;
  relativePath: string;
  size: number;
  modifiedAt?: string;
}

export function installerBuild(relativePath: string): number {
  const match = /^lacodex\/desktop\/(\d+)\//.exec(relativePath.replace(/\\/g, '/'));
  return match ? Number(match[1]) : 0;
}

export function preferredExtensions(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return ['.dmg', '.zip'];
  if (platform === 'win32') return ['.exe'];
  return ['.appimage', '.deb'];
}

export function newestInstaller(files: InstallerFile[], platform: NodeJS.Platform): InstallerFile | null {
  const wanted = preferredExtensions(platform);
  const matches = files.filter((file) => wanted.some((ext) => file.originalFileName.toLowerCase().endsWith(ext)));
  matches.sort(
    (a, b) => installerBuild(b.relativePath) - installerBuild(a.relativePath) || (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''),
  );
  for (const ext of wanted) {
    const found = matches.find((file) => file.originalFileName.toLowerCase().endsWith(ext));
    if (found) return found;
  }
  return null;
}
