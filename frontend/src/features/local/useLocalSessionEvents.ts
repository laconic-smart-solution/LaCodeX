import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { getDesktop } from '@/platform/desktop';
import { useSessionEventsStore } from '@/stores/sessionEvents';

// Local hosts keep working when their chat is closed. Keep the IPC subscription
// in the authenticated shell so switching pages cannot lose the end of a turn.
export function useLocalSessionEvents() {
  useEffect(() => {
    const agent = getDesktop()?.localAgent;
    if (!agent) return;
    const active = new Set<string>();
    const unsubscribe = agent.onEvent((raw) => {
      if (!raw?.session_id) return;
      active.add(raw.session_id);
      const store = useSessionEventsStore.getState();
      const stream = store.sessions[raw.session_id];
      const delta = raw.ephemeral || raw.type === 'text_delta' || raw.type === 'thinking_delta';
      if (!delta && stream?.events.some(
        (event) => event.event_id === raw.event_id || event.data.client_event_id === raw.event_id,
      )) return;
      store.ingestEvent({ ...raw, sequence: delta ? null : (stream?.lastSequence ?? 0) + 1 });
    });
    return () => {
      unsubscribe();
      const store = useSessionEventsStore.getState();
      for (const stream of Object.values(store.sessions)) {
        if (stream.localHistorySequence !== undefined || active.has(stream.sessionId)) {
          store.resetSession(stream.sessionId);
        }
      }
    };
  }, []);
}

export function useLocalHistory(sessionId: string | undefined) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!sessionId) return;
    const cursor = useSessionEventsStore.getState().sessions[sessionId]?.localHistorySequence;
    let cancelled = false;
    void queryClient.fetchQuery({
      queryKey: [...queryKeys.session(sessionId), 'local-history', cursor],
      queryFn: () => sessionsApi.events(sessionId, cursor ?? 0, 100, { latest: cursor === undefined }),
      staleTime: 0,
      gcTime: 0,
    }).then((rows) => {
      if (!cancelled) useSessionEventsStore.getState().hydrateLocalHistory(sessionId, rows);
    }).catch(() => {
      // Live IPC still works offline. Retry history the next time the chat opens.
    });
    return () => { cancelled = true; };
  }, [queryClient, sessionId]);
}
