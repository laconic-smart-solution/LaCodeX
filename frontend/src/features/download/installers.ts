import { apiDownload, apiFetch } from '@/api/client';

export type InstallerFile = {
  originalFileName: string;
  relativePath: string;
  size: number;
  modifiedAt?: string;
};

export type PlatformId = 'windows' | 'mac' | 'linux';

export async function listInstallers(): Promise<InstallerFile[]> {
  const body = await apiFetch<{ files?: InstallerFile[] }>('/desktop/installers');
  return body.files ?? [];
}

export function downloadInstaller(file: InstallerFile): Promise<void> {
  return apiDownload('/desktop/installers/download', { relativePath: file.relativePath }, file.originalFileName);
}

function extension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

/** Newest file whose extension is the first match in the preferred order. */
export function latestInstaller(files: InstallerFile[], extensions: string[]): InstallerFile | undefined {
  const wanted = new Set(extensions);
  const matches = files.filter((file) => wanted.has(extension(file.originalFileName)));
  matches.sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''));
  for (const ext of extensions) {
    const found = matches.find((file) => extension(file.originalFileName) === ext);
    if (found) return found;
  }
  return undefined;
}

export function formatInstallerSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
