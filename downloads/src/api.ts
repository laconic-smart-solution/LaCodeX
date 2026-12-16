export type Platform = 'windows' | 'macos' | 'linux' | 'other'

export interface BuildFile {
  name: string
  platform: Platform
  size: number
  sha256: string | null
  uploadedAt: string
}

export interface Build {
  build: number
  version: string | null
  commit: string | null
  createdAt: string
  files: BuildFile[]
}

// Relative to the page, so it works under any path the site is served from.
export const fileUrl = (build: number, name: string) => `./api/builds/${build}/${encodeURIComponent(name)}`

export async function fetchBuilds(signal?: AbortSignal): Promise<Build[]> {
  const res = await fetch('./api/builds', { signal })
  if (!res.ok) throw new Error(`The list could not be loaded (${res.status}).`)
  const data = (await res.json()) as { builds: Build[] }
  return data.builds
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / 1024 / 1024).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export const PLATFORMS: Array<{ id: Platform; label: string; hint: string }> = [
  { id: 'windows', label: 'Windows', hint: 'Run the installer. If Windows SmartScreen appears, choose More info, then Run anyway.' },
  { id: 'macos', label: 'macOS', hint: 'Open the disk image and drag the app to Applications. The first time, right-click the app and choose Open.' },
  { id: 'linux', label: 'Linux', hint: 'For an AppImage, make it executable (chmod +x) and run it. A .deb installs with your package manager.' },
]
