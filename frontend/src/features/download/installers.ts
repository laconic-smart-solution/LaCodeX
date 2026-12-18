export type InstallerFile = {
  originalFileName: string;
  relativePath: string;
  size: number;
  modifiedAt?: string;
};

const FILE_SERVICE = (
  import.meta.env.VITE_FILE_SERVICE_URL || 'https://pdn-api-files.laconic.co.th'
).replace(/\/$/, '');

export type PlatformId = 'windows' | 'mac' | 'linux';

export function installerDownloadUrl(relativePath: string): string {
  return `${FILE_SERVICE}/api/file/v1/installers/download?relativePath=${encodeURIComponent(relativePath)}`;
}

export async function listInstallers(): Promise<InstallerFile[]> {
  const response = await fetch(`${FILE_SERVICE}/api/file/v1/installers`);
  const body = (await response.json()) as {
    success?: boolean;
    data?: { files?: InstallerFile[] };
  };
  if (!response.ok || body.success === false) {
    throw new Error('Could not load installers');
  }
  return body.data?.files ?? [];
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
