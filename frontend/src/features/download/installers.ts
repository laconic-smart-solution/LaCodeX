import { ApiError, apiFetch, buildApiUrl } from '@/api/client';
import { apiRaw } from '@/api/desktopFetch';
import { ensureFreshAccessToken, refreshSession } from '@/auth/refresh';
import { usesBearerToken } from '@/auth/tokenStorage';
import type { ErrorResponse } from '@/api/types';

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

export async function downloadInstaller(
  file: InstallerFile,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const headers = new Headers();
  if (usesBearerToken()) {
    const token = await ensureFreshAccessToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  const downloadUrl = buildApiUrl('/desktop/installers/download', { relativePath: file.relativePath });
  let response = await apiRaw(downloadUrl, { headers }, 600_000);
  if (response.status === 401 && usesBearerToken() && (await refreshSession())) {
    const retryHeaders = new Headers();
    const token = await ensureFreshAccessToken();
    if (token) retryHeaders.set('Authorization', `Bearer ${token}`);
    response = await apiRaw(downloadUrl, { headers: retryHeaders }, 600_000);
  }
  if (!response.ok || !response.body) {
    let message = 'Download failed';
    try {
      const parsed = (await response.json()) as Partial<ErrorResponse>;
      message = parsed.error?.message || message;
    } catch {
      // The body is not an error envelope.
    }
    throw new ApiError({ status: response.status, code: `HTTP_${response.status}`, message });
  }

  const total = Number(response.headers.get('Content-Length')) || file.size;
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    loaded += value.byteLength;
    if (total > 0) onProgress?.(Math.min(100, Math.round((loaded / total) * 100)));
  }
  if (incompleteDownload(loaded, total)) {
    throw new ApiError({
      status: 0,
      code: 'DOWNLOAD_INCOMPLETE',
      message: 'The installer download stopped before the file was complete.',
    });
  }

  const blob = new Blob(chunks);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.originalFileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser reads this URL after the click. Revoking it immediately can save a short file.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

export function incompleteDownload(loaded: number, expected: number): boolean {
  return expected > 0 && loaded !== expected;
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
