function publicUrl(value: string | undefined): string | null {
  const raw = value?.trim() ?? '';
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function installationGuideUrl(): string | null {
  return publicUrl(import.meta.env.VITE_INSTALLATION_GUIDE_URL);
}

export function pricingUrl(): string | null {
  return publicUrl(import.meta.env.VITE_PRICING_URL);
}

export function openExternalLink(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}
