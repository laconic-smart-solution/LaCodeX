export interface InstallerFile {
  originalFileName: string;
  relativePath: string;
  size: number;
  modifiedAt?: string;
}

export function installerBuild(relativePath: string): number {
  const match = /^lacodex\/desktop\/(\d+)\/[^/]+$/.exec(relativePath.replace(/\\/g, '/'));
  const build = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(build) ? build : 0;
}

export function preferredExtensions(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return ['.dmg', '.zip'];
  if (platform === 'win32') return ['.exe'];
  return ['.appimage', '.deb'];
}

export function newestInstaller(files: InstallerFile[], platform: NodeJS.Platform): InstallerFile | null {
  const wanted = preferredExtensions(platform);
  const matches = files.filter((file) =>
    typeof file?.relativePath === 'string' && installerBuild(file.relativePath) > 0 &&
    typeof file.originalFileName === 'string' && wanted.some((ext) =>
      file.originalFileName.toLowerCase().endsWith(ext) && file.relativePath.toLowerCase().endsWith(ext)),
  );
  matches.sort(
    (a, b) => installerBuild(b.relativePath) - installerBuild(a.relativePath)
      || wanted.findIndex((ext) => a.originalFileName.toLowerCase().endsWith(ext))
        - wanted.findIndex((ext) => b.originalFileName.toLowerCase().endsWith(ext))
      || (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''),
  );
  return matches[0] ?? null;
}
