import { apiFetch } from '../client';
import type {
  ApprovalDecision,
  ApprovalOut,
  ApprovalStatus,
  MessageAccepted,
  MessageCreate,
  Page,
  SessionCreate,
  SessionEventOut,
  SessionOut,
  SessionStatus,
  SessionUpdate,
} from '../types';

export const sessionsApi = {
  list(params?: {
    projectId?: string;
    status?: SessionStatus;
    limit?: number;
    offset?: number;
  }) {
    return apiFetch<Page<SessionOut>>('/sessions', {
      query: {
        project_id: params?.projectId,
        status: params?.status,
        limit: params?.limit ?? 50,
        offset: params?.offset ?? 0,
      },
    });
  },
  get(sessionId: string) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}`);
  },
  create(body: SessionCreate) {
    return apiFetch<SessionOut>('/sessions', { method: 'POST', body });
  },
  update(sessionId: string, body: SessionUpdate) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}`, { method: 'PATCH', body });
  },
  sendMessage(sessionId: string, body: MessageCreate) {
    return apiFetch<MessageAccepted>(`/sessions/${sessionId}/messages`, {
      method: 'POST',
      body,
    });
  },
  interrupt(sessionId: string) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}/interrupt`, { method: 'POST' });
  },
  stop(sessionId: string) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}/stop`, { method: 'POST' });
  },
  resume(sessionId: string) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}/resume`, { method: 'POST' });
  },
  /** New session with the conversation up to and including one message. */
  fork(sessionId: string, body: { event_id: string; title?: string }) {
    return apiFetch<SessionOut>(`/sessions/${sessionId}/fork`, { method: 'POST', body });
  },
  delete(sessionId: string) {
    return apiFetch<void>(`/sessions/${sessionId}`, { method: 'DELETE' });
  },
  events(
    sessionId: string,
    afterSequence = 0,
    limit = 500,
    options?: { latest?: boolean; beforeSequence?: number },
  ) {
    return apiFetch<SessionEventOut[]>(`/sessions/${sessionId}/events`, {
      query: {
        after_sequence: afterSequence,
        limit,
        latest: options?.latest ? true : undefined,
        before_sequence: options?.beforeSequence,
      },
    });
  },
  approvals(sessionId: string, status?: ApprovalStatus) {
    return apiFetch<ApprovalOut[]>(`/sessions/${sessionId}/approvals`, {
      query: { status },
    });
  },
  decideApproval(sessionId: string, approvalId: string, body: ApprovalDecision) {
    return apiFetch<ApprovalOut>(`/sessions/${sessionId}/approvals/${approvalId}`, {
      method: 'POST',
      body,
    });
  },
};
