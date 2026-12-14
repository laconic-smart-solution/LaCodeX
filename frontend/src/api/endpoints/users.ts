import { apiFetch } from '../client';
import type {
  DepartmentCreate,
  DepartmentOut,
  MeOut,
  Page,
  ProfileUpdate,
  UserCreate,
  UserOut,
  UserUpdate,
} from '../types';

export interface ClaudeKeyStatus {
  configured: boolean;
  hint: string | null;
}

export interface LcnKeyIssued {
  api_key: string;
  prefix: string;
}

export const usersApi = {
  me() {
    return apiFetch<MeOut>('/users/me', { suppressGlobalError: true });
  },
  updateMe(body: ProfileUpdate) {
    return apiFetch<MeOut>('/users/me', { method: 'PATCH', body });
  },
  changePassword(currentPassword: string, newPassword: string) {
    return apiFetch<void>('/users/me/password', {
      method: 'POST',
      body: { current_password: currentPassword, new_password: newPassword },
      suppressGlobalError: true,
    });
  },
  setPassword(userId: string, password: string) {
    return apiFetch<void>(`/users/${userId}/password`, { method: 'PUT', body: { password } });
  },
  setClaudeKey(userId: string, apiKey: string) {
    return apiFetch<ClaudeKeyStatus>(`/users/${userId}/claude-key`, {
      method: 'PUT',
      body: { api_key: apiKey },
      suppressGlobalError: true,
    });
  },
  removeClaudeKey(userId: string) {
    return apiFetch<ClaudeKeyStatus>(`/users/${userId}/claude-key`, { method: 'DELETE' });
  },
  generateLcnKey(userId: string) {
    return apiFetch<LcnKeyIssued>(`/users/${userId}/lcn-key`, {
      method: 'POST',
      suppressGlobalError: true,
    });
  },
  generateMyLcnKey() {
    return apiFetch<LcnKeyIssued>('/users/me/lcn-key', {
      method: 'POST',
      suppressGlobalError: true,
    });
  },
  list(params?: {
    search?: string;
    department?: string;
    active?: boolean | null;
    limit?: number;
    offset?: number;
  }) {
    return apiFetch<Page<UserOut>>('/users', {
      query: {
        search: params?.search,
        department: params?.department,
        active: params?.active ?? undefined,
        limit: params?.limit ?? 50,
        offset: params?.offset ?? 0,
      },
    });
  },
  get(userId: string) {
    return apiFetch<UserOut>(`/users/${userId}`);
  },
  create(body: UserCreate) {
    return apiFetch<UserOut>('/users', { method: 'POST', body });
  },
  update(userId: string, body: UserUpdate) {
    return apiFetch<UserOut>(`/users/${userId}`, { method: 'PATCH', body });
  },
  listDepartments() {
    return apiFetch<DepartmentOut[]>('/departments');
  },
  createDepartment(body: DepartmentCreate) {
    return apiFetch<DepartmentOut>('/departments', { method: 'POST', body });
  },
};
