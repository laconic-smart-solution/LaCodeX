import { apiFetch } from '../client';

export interface ReleaseOut {
  id: string;
  version: string;
  timezone: string;
  released_at: string;
  developer_name: string;
  git_sha: string | null;
}

export const releasesApi = {
  current() {
    return apiFetch<ReleaseOut>('/releases/current');
  },
};
