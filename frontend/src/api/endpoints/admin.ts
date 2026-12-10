import { apiFetch } from '../client';
import type {
  AdminDashboardResponse,
  AdminUsageResponse,
  AuditLogOut,
  BackupOut,
  Page,
  UserOut,
  WorkspaceLimitsUpdate,
  WorkspaceOut,
} from '../types';

export const adminApi = {
  dashboard() {
    return apiFetch<AdminDashboardResponse>('/admin/dashboard');
  },
  users(params?: { limit?: number; offset?: number }) {
    return apiFetch<Page<UserOut>>('/admin/users', {
      query: { limit: params?.limit ?? 100, offset: params?.offset ?? 0 },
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
