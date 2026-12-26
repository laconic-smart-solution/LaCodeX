import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '@/api/client';
import { sessionsApi } from '@/api/endpoints';
import { useI18n } from '@/i18n';
import type { SessionEventEnvelope } from '@/realtime/types';
import { type Chapter, useChaptersStore } from '@/stores/chapters';
import { useSessionEventsStore } from '@/stores/sessionEvents';
import { useUiStore } from '@/stores/ui';
import type { MessageActions } from './messageActions';
import { messageKey, messageLabel } from './messageText';
import { safeFileName } from './useAttachments';

const PAGE = 100;
const NONE: Chapter[] = [];

/** Loads the page of history before the oldest message shown. Returns whether even older ones remain. */
export async function loadEarlierEvents(sessionId: string): Promise<boolean> {
  const first = useSessionEventsStore.getState().sessions[sessionId]?.events[0]?.sequence;
  if (!first || first <= 1) return false;
  const after = Math.max(0, first - 1 - PAGE);
  const rows = await sessionsApi.events(sessionId, after, PAGE);
  const older = rows.filter((row) => row.sequence !== null && row.sequence < first);
  useSessionEventsStore.getState().prependEvents(sessionId, older as SessionEventEnvelope[]);
  return older.length > 0 && after > 0;
}

/** Lets React draw what was just loaded. A timer also runs while the window is in the background. */
const drawn = () => new Promise((resolve) => setTimeout(resolve, 30));

export function useMessageActions({
  sessionId,
  title,
  scrollRef,
  composerRef,
  stopFollowing,
  onAttach,
  onFork,
  onEarlierLoaded,
  enabled = true,
}: {
  sessionId: string | null | undefined;
  title: string | undefined;
  scrollRef: RefObject<HTMLElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  /** Stops auto-scroll, which would pull the view back to the newest message. */
  stopFollowing: () => void;
  /** Leave out while the chat box cannot take files. */
  onAttach?: (files: File[]) => void;
  /** Creates and opens the new session. Leave out when this session cannot be forked here. */
  onFork?: (eventId: string, title: string) => Promise<void>;
  onEarlierLoaded?: (more: boolean) => void;
  enabled?: boolean;
}): { actions: MessageActions; chapters: Chapter[]; jumpTo: (chapter: Chapter) => void } {
  const { t } = useI18n();
  const addToast = useUiStore((s) => s.addToast);
  const chapters = useChaptersStore((s) => (sessionId && enabled ? s.bySession[sessionId] : undefined)) ?? NONE;
  const toggle = useChaptersStore((s) => s.toggle);
  const [forking, setForking] = useState(false);
  const current = useRef(sessionId);

  useEffect(() => {
    current.current = sessionId;
    if (sessionId && enabled) useChaptersStore.getState().open(sessionId);
  }, [sessionId, enabled]);

  const pinned = useMemo(() => new Set(chapters.map((c) => c.key)), [chapters]);

  const fork = async (event: SessionEventEnvelope) => {
    if (!onFork || forking) return;
    setForking(true);
    try {
      const suffix = t('message.forkSuffix');
      await onFork(messageKey(event), `${(title || t('sidebar.untitled')).slice(0, 300 - suffix.length)}${suffix}`);
      addToast({ title: t('message.forked'), description: t('message.forkHint'), variant: 'success' });
    } catch (err) {
      addToast({
        title: t('message.forkFailed'),
        description: err instanceof Error ? err.message : undefined,
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    } finally {
      setForking(false);
    }
  };

  const actions: MessageActions = {
    pinned,
    forking,
    focusComposer: () => composerRef.current?.focus(),
    togglePin:
      sessionId && enabled
        ? (event, label) => toggle(sessionId, { key: messageKey(event), label, at: event.created_at })
        : undefined,
    attach: onAttach
      ? (content) => {
          const name = safeFileName(messageLabel(content, 40).replace(/…$/, ''));
          onAttach([new File([content], `${name}.md`, { type: 'text/markdown' })]);
        }
      : undefined,
    fork: onFork && sessionId ? (event) => void fork(event) : undefined,
  };

  const jumpTo = useCallback(
    (chapter: Chapter) => {
      if (!sessionId) return;
      const find = () =>
        Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[data-message-key]') ?? []).find(
          (el) => el.dataset.messageKey === chapter.key,
        );
      const run = async () => {
        stopFollowing();
        let target = find();
        // Only the newest part of a long chat is loaded, so go back until the message is there.
        for (let more = true; !target && more; ) {
          more = await loadEarlierEvents(sessionId);
          onEarlierLoaded?.(more);
          await drawn();
          if (current.current !== sessionId) return;
          target = find();
        }
        if (!target) {
          addToast({ title: t('message.chapterMissing'), variant: 'warning' });
          return;
        }
        target.scrollIntoView({ block: 'start' });
        target.focus({ preventScroll: true });
        target.dataset.flash = '';
        setTimeout(() => delete target.dataset.flash, 1500);
      };
      run().catch(() => addToast({ title: t('message.chapterMissing'), variant: 'error' }));
    },
    [sessionId, scrollRef, stopFollowing, onEarlierLoaded, addToast, t],
  );

  return { actions, chapters, jumpTo };
}
