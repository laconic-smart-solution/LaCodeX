import { create } from 'zustand';

/** A pinned message. Kept on this device only, like the sidebar's pinned sessions. */
export interface Chapter {
  /** See messageKey(): stays the same when a live local message is reloaded from history. */
  key: string;
  label: string;
  at: string;
}

const storageKey = (sessionId: string) => `laconic_chapters_${sessionId}`;

function load(sessionId: string): Chapter[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(storageKey(sessionId)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Partial<Chapter> | null>).filter(
      (c): c is Chapter =>
        typeof c?.key === 'string' && typeof c.label === 'string' && typeof c.at === 'string',
    );
  } catch {
    return [];
  }
}

interface ChaptersState {
  bySession: Record<string, Chapter[]>;
  open: (sessionId: string) => void;
  toggle: (sessionId: string, chapter: Chapter) => void;
  forget: (sessionId: string) => void;
}

export const useChaptersStore = create<ChaptersState>((set, get) => ({
  bySession: {},

  open(sessionId) {
    if (get().bySession[sessionId]) return;
    set((s) => ({ bySession: { ...s.bySession, [sessionId]: load(sessionId) } }));
  },

  toggle(sessionId, chapter) {
    // Read again: another window may have changed the list.
    const saved = load(sessionId);
    const next = saved.some((c) => c.key === chapter.key)
      ? saved.filter((c) => c.key !== chapter.key)
      : [...saved, chapter].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    try {
      if (next.length) window.localStorage.setItem(storageKey(sessionId), JSON.stringify(next));
      else window.localStorage.removeItem(storageKey(sessionId));
    } catch {
      // Storage is full or blocked: the pin still works until the page closes.
    }
    set((s) => ({ bySession: { ...s.bySession, [sessionId]: next } }));
  },

  forget(sessionId) {
    window.localStorage.removeItem(storageKey(sessionId));
    set((s) => {
      const bySession = { ...s.bySession };
      delete bySession[sessionId];
      return { bySession };
    });
  },
}));
