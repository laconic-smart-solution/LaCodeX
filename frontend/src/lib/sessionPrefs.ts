/** Local-only session list state: pin, unread, archive, and sections. */

export interface SessionPrefs {
  pinned: string[];
  unread: string[];
  archived: string[];
  sections: string[];
  sectionOf: Record<string, string>;
}

const EMPTY: SessionPrefs = { pinned: [], unread: [], archived: [], sections: [], sectionOf: {} };

function key(userId: string): string {
  return `laconic_session_prefs_${userId}`;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function loadSessionPrefs(userId: string): SessionPrefs {
  if (typeof window === 'undefined' || !userId) return { ...EMPTY, sectionOf: {} };
  try {
    const raw = window.localStorage.getItem(key(userId));
    if (!raw) return { ...EMPTY, sectionOf: {} };
    const parsed = JSON.parse(raw) as Partial<SessionPrefs>;
    const sectionOf: Record<string, string> = {};
    if (parsed.sectionOf && typeof parsed.sectionOf === 'object') {
      for (const [id, section] of Object.entries(parsed.sectionOf)) {
        if (typeof section === 'string' && section) sectionOf[id] = section;
      }
    }
    return {
      pinned: strings(parsed.pinned),
      unread: strings(parsed.unread),
      archived: strings(parsed.archived),
      sections: strings(parsed.sections),
      sectionOf,
    };
  } catch {
    return { ...EMPTY, sectionOf: {} };
  }
}

export function saveSessionPrefs(userId: string, prefs: SessionPrefs): void {
  if (typeof window === 'undefined' || !userId) return;
  window.localStorage.setItem(key(userId), JSON.stringify(prefs));
}

export function toggleId(list: string[], id: string, on: boolean): string[] {
  const has = list.includes(id);
  if (on && !has) return [...list, id];
  if (!on && has) return list.filter((item) => item !== id);
  return list;
}
