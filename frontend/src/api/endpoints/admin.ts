import { apiFetch } from '../client';
import type {
  AdminDashboardResponse,
  AdminUsageResponse,
  AuditLogOut,
  BackupOut,
  Page,
  ProjectOut,
  SessionEventOut,
  SessionOut,
  UserOut,
  WorkspaceLimitsUpdate,
  WorkspaceOut,
} from '../types';

export type AdminUserActivity = {
  credit_balance_usd: string;
  project_count: number;
  session_count: number;
  estimated_cost_usd: string;
  cost_note: string;
};

export type AdminBillingPayment = {
  reference: string;
  kind: string;
  label: string;
  amount: string;
  currency: string;
  status: string;
  paid_at: string | null;
  received_at: string | null;
  received_by: string | null;
  timezone: string | null;
  created_at: string;
};

export const adminApi = {
  dashboard() {
    return apiFetch<AdminDashboardResponse>('/admin/dashboard');
  },
  users(params?: { limit?: number; offset?: number }) {
    return apiFetch<Page<UserOut>>('/admin/users', {
      query: { limit: params?.limit ?? 100, offset: params?.offset ?? 0 },
    });
  },
  user(userId: string) {
    return apiFetch<UserOut>(`/admin/users/${userId}`);
  },
  userActivity(userId: string) {
    return apiFetch<AdminUserActivity>(`/admin/users/${userId}/activity`);
  },
  userPayments(userId: string) {
    return apiFetch<AdminBillingPayment[]>(`/admin/users/${userId}/payments`);
  },
  manualTopUp(userId: string, amount: string, requestId: string) {
    return apiFetch<AdminBillingPayment>(`/admin/users/${userId}/manual-topups`, {
      method: 'POST',
      body: { amount, request_id: requestId },
    });
  },
  receivePayment(userId: string, reference: string) {
    return apiFetch<AdminBillingPayment>(`/admin/users/${userId}/payments/${reference}/receive`, {
      method: 'POST',
    });
  },
  userProjects(userId: string, params?: { limit?: number; offset?: number }) {
    return apiFetch<Page<ProjectOut>>(`/admin/users/${userId}/projects`, {
      query: { limit: params?.limit ?? 50, offset: params?.offset ?? 0 },
    });
  },
  userSessions(userId: string, params?: { projectId?: string; limit?: number; offset?: number }) {
    return apiFetch<Page<SessionOut>>(`/admin/users/${userId}/sessions`, {
      query: {
        project_id: params?.projectId,
        limit: params?.limit ?? 50,
        offset: params?.offset ?? 0,
      },
    });
  },
  userSession(userId: string, sessionId: string) {
    return apiFetch<SessionOut>(`/admin/users/${userId}/sessions/${sessionId}`);
  },
  userSessionEvents(userId: string, sessionId: string, afterSequence = 0, limit = 500) {
    return apiFetch<SessionEventOut[]>(`/admin/users/${userId}/sessions/${sessionId}/events`, {
      query: { after_sequence: afterSequence, limit },
    });
  },
  workspaces(params?: { status?: string; limit?: number; offset?: number }) {
    return apiFetch<Page<WorkspaceOut>>('/admin/workspaces', {
      query: {
        status: params?.status,
        limit: params?.limit ?? 50,
        offset: params?.offset ?? 0,
      },
    });
  },
  updateWorkspaceLimits(workspaceId: string, body: WorkspaceLimitsUpdate) {
    return apiFetch<WorkspaceOut>(`/admin/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body,
    });
  },
  backupWorkspace(workspaceId: string) {
    return apiFetch<BackupOut>(`/admin/workspaces/${workspaceId}/backups`, {
      method: 'POST',
    });
  },
  restoreWorkspace(workspaceId: string, fileName: string) {
    return apiFetch<{ restored: string }>(`/admin/workspaces/${workspaceId}/restore`, {
      method: 'POST',
      query: { file_name: fileName },
    });
  },
  usage(params?: { since?: string; days?: number }) {
    return apiFetch<AdminUsageResponse>('/admin/usage', {
      query: { since: params?.since, days: params?.days ?? 30 },
    });
  },
  auditLogs(params?: {
    action?: string;
    actorId?: string;
    resourceType?: string;
    since?: string;
    limit?: number;
    offset?: number;
  }) {
    return apiFetch<Page<AuditLogOut>>('/admin/audit-logs', {
      query: {
        action: params?.action,
        actor_id: params?.actorId,
        resource_type: params?.resourceType,
        since: params?.since,
        limit: params?.limit ?? 50,
        offset: params?.offset ?? 0,
      },
    });
  },
};
