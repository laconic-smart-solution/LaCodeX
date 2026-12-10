import { apiFetch } from '../client';
import type { BackupOut, WorkspaceOut, WorkspaceStatusOut } from '../types';

export const workspacesApi = {
  me() {
    return apiFetch<WorkspaceOut>('/workspaces/me');
  },
  status() {
    return apiFetch<WorkspaceStatusOut>('/workspaces/me/status');
  },
  start() {
    return apiFetch<WorkspaceOut>('/workspaces/me/start', { method: 'POST' });
  },
  stop() {
    return apiFetch<WorkspaceOut>('/workspaces/me/stop', { method: 'POST' });
  },
  listBackups() {
    return apiFetch<BackupOut[]>('/workspaces/me/backups');
  },
  createBackup() {
    return apiFetch<BackupOut>('/workspaces/me/backups', { method: 'POST' });
  },
};
