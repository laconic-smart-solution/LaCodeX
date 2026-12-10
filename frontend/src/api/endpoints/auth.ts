import { apiFetch } from '../client';
import type { DevTokenRequest, Message, TokenOut } from '../types';

export const authApi = {
  devToken(body: DevTokenRequest) {
    return apiFetch<TokenOut>('/auth/dev-token', {
      method: 'POST',
      body,
      skipAuth: true,
      suppressGlobalError: true,
    });
  },
  logout() {
    return apiFetch<Message>('/auth/logout', {
      method: 'POST',
      suppressGlobalError: true,
    });
  },
  healthReady() {
    return apiFetch<Record<string, unknown>>('/health/ready', {
      skipAuth: true,
      suppressGlobalError: true,
    });
  },
};
