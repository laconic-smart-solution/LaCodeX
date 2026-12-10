import { apiFetch } from '../client';
import type {
  BranchIn,
  CommitIn,
  GitBranchesResponse,
  GitCommitResponse,
  GitDiffResponse,
  GitHubConnection,
  GitHubRepository,
  GitPushResponse,
  GitStatusResponse,
  InstallationIn,
  LinkRepositoryIn,
  PullRequestIn,
  PullRequestResponse,
  PushIn,
  RepositoryOut,
} from '../types';

export const gitApi = {
  init(projectId: string) {
    return apiFetch<{ initialized: boolean }>(`/projects/${projectId}/git/init`, {
      method: 'POST',
    });
  },
  status(projectId: string) {
    return apiFetch<GitStatusResponse>(`/projects/${projectId}/git/status`, {
      suppressGlobalError: true,
    });
  },
  diff(projectId: string, params?: { staged?: boolean; path?: string }) {
    return apiFetch<GitDiffResponse>(`/projects/${projectId}/git/diff`, {
      query: { staged: params?.staged ?? false, path: params?.path },
      suppressGlobalError: true,
    });
  },
  branches(projectId: string) {
    return apiFetch<GitBranchesResponse>(`/projects/${projectId}/git/branches`, {
      suppressGlobalError: true,
    });
  },
  createBranch(projectId: string, body: BranchIn) {
    return apiFetch<{ branch: string }>(`/projects/${projectId}/git/branches`, {
      method: 'POST',
      body,
    });
  },
  commit(projectId: string, body: CommitIn) {
    return apiFetch<GitCommitResponse>(`/projects/${projectId}/git/commit`, {
      method: 'POST',
      body,
    });
  },
  push(projectId: string, body: PushIn) {
    return apiFetch<GitPushResponse>(`/projects/${projectId}/git/push`, {
      method: 'POST',
      body,
    });
  },
  listConnections() {
    return apiFetch<GitHubConnection[]>('/github/connections', {
      suppressGlobalError: true,
    });
  },
  registerConnection(body: InstallationIn) {
    return apiFetch<GitHubConnection>('/github/connections', {
      method: 'POST',
      body,
    });
  },
  listConnectionRepos(connectionId: string) {
    return apiFetch<GitHubRepository[]>(`/github/connections/${connectionId}/repositories`, {
      suppressGlobalError: true,
    });
  },
  linkRepository(projectId: string, body: LinkRepositoryIn) {
    return apiFetch<RepositoryOut>(`/projects/${projectId}/repository`, {
      method: 'POST',
      body,
    });
  },
  createPullRequest(projectId: string, body: PullRequestIn) {
    return apiFetch<PullRequestResponse>(`/projects/${projectId}/pull-requests`, {
      method: 'POST',
      body,
    });
  },
};
