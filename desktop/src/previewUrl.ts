/** Allow only ordinary web addresses in the desktop preview pane. */
export function cleanPreviewUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** CSS pixels from the page, scaled by the window zoom so the preview lines up. */
export function scalePreviewBounds(
  bounds: { x: number; y: number; width: number; height: number },
  zoom: number,
): { x: number; y: number; width: number; height: number } {
  const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: bounds.x * factor,
    y: bounds.y * factor,
    width: bounds.width * factor,
    height: bounds.height * factor,
  };
}

export function cleanPreviewBounds(value: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const nums = ['x', 'y', 'width', 'height'].map((key) => raw[key]);
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null;
  const [x, y, width, height] = nums as number[];
  if (width < 0 || height < 0 || width > 10000 || height > 10000) return null;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}
