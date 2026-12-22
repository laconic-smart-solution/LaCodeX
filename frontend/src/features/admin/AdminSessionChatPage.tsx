import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { adminApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { SessionEventOut } from '@/api/types';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { ChatEventItem } from '@/features/chat/ChatEventItem';
import { formatEstimatedUsd } from '@/lib/utils';
import type { SessionEventEnvelope } from '@/realtime/types';
import { buildTimeline } from '@/stores/sessionEvents';

const EVENT_PAGE = 500;

async function loadSessionEvents(userId: string, sessionId: string): Promise<SessionEventOut[]> {
  const events: SessionEventOut[] = [];
  let after = 0;
  for (;;) {
    const page = await adminApi.userSessionEvents(userId, sessionId, after, EVENT_PAGE);
    events.push(...page);
    const last = page[page.length - 1]?.sequence;
    if (page.length < EVENT_PAGE || last == null) break;
    after = last;
  }
  return events;
}

function toEnvelope(row: SessionEventOut): SessionEventEnvelope {
  return {
    event_id: row.event_id,
    session_id: row.session_id,
    sequence: row.sequence,
    type: row.type,
    data: row.data,
    created_at: row.created_at,
    ephemeral: row.ephemeral,
  };
}

export function AdminSessionChatPage() {
  const { userId = '', sessionId = '' } = useParams();

  const userQuery = useQuery({
    queryKey: queryKeys.adminUser(userId),
    queryFn: () => adminApi.user(userId),
    enabled: Boolean(userId),
  });
  const sessionQuery = useQuery({
    queryKey: queryKeys.adminUserSession(userId, sessionId),
    queryFn: () => adminApi.userSession(userId, sessionId),
    enabled: Boolean(userId && sessionId),
  });
  const eventsQuery = useQuery({
    queryKey: queryKeys.adminUserSessionEvents(userId, sessionId),
    queryFn: () => loadSessionEvents(userId, sessionId),
    enabled: Boolean(userId && sessionId),
  });

  if (sessionQuery.isPending || eventsQuery.isPending) return <LoadingState label="Loading chat…" />;
  if (sessionQuery.error || !sessionQuery.data) {
    return (
      <ErrorState
        error={sessionQuery.error}
        title="Could not load this session"
        onRetry={() => void sessionQuery.refetch()}
      />
    );
  }
  if (eventsQuery.error) {
    return (
      <ErrorState error={eventsQuery.error} title="Could not load this chat" onRetry={() => void eventsQuery.refetch()} />
    );
  }

  const session = sessionQuery.data;
  const timeline = buildTimeline((eventsQuery.data ?? []).map(toEnvelope), {});

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-6 lg:p-8">
      <div>
        <Link
          to={`/admin/users/${userId}`}
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {userQuery.data?.display_name ?? 'User'}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{session.title}</h1>
          <StatusBadge status={session.status} />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Read-only chat. {formatEstimatedUsd(session.estimated_cost_usd)} est. · {session.model}
          {session.location === 'local' ? ' · On this computer' : ' · Server'}
        </p>
      </div>

      <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
        {timeline.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No chat history is stored for this session.</p>
        ) : (
          timeline.map((item) => (
            <ChatEventItem key={item.key} item={item} projectId={session.project_id ?? undefined} />
          ))
        )}
      </div>
    </div>
  );
}
