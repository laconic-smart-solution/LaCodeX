import { apiFetch } from '../client';
import type { Page, ProjectCreate, ProjectOut, ProjectUpdate } from '../types';

export const projectsApi = {
  list(params?: { limit?: number; offset?: number }) {
    return apiFetch<Page<ProjectOut>>('/projects', {
      query: { limit: params?.limit ?? 50, offset: params?.offset ?? 0 },
    });
  },
  get(projectId: string) {
    return apiFetch<ProjectOut>(`/projects/${projectId}`);
  },
  create(body: ProjectCreate) {
    return apiFetch<ProjectOut>('/projects', { method: 'POST', body });
  },
  update(projectId: string, body: ProjectUpdate) {
    return apiFetch<ProjectOut>(`/projects/${projectId}`, { method: 'PATCH', body });
  },
  delete(projectId: string) {
    return apiFetch<void>(`/projects/${projectId}`, { method: 'DELETE' });
  },
};
