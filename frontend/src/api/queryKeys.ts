export const queryKeys = {
  me: ['me'] as const,
  release: ['releases', 'current'] as const,
  devices: ['devices'] as const,
  healthReady: ['health', 'ready'] as const,
  workspaceMe: ['workspace', 'me'] as const,
  workspaceStatus: ['workspace', 'me', 'status'] as const,
  workspaceBackups: ['workspace', 'me', 'backups'] as const,
  projects: (params?: { limit?: number; offset?: number }) => ['projects', params ?? {}] as const,
  project: (id: string) => ['projects', id] as const,
  fileTree: (projectId: string, path = '', includeHidden = false) =>
    ['files', 'tree', projectId, path, includeHidden] as const,
  fileContent: (projectId: string, path: string) => ['files', 'content', projectId, path] as const,
  fileSearch: (projectId: string, q: string, regex: boolean, glob: string) =>
    ['files', 'search', projectId, q, regex, glob] as const,
  sessions: (params?: { projectId?: string; status?: string; limit?: number; offset?: number }) =>
    ['sessions', params ?? {}] as const,
  session: (id: string) => ['sessions', id] as const,
  sessionApprovals: (id: string, status?: string) =>
    ['sessions', id, 'approvals', status ?? 'ALL'] as const,
  gitStatus: (projectId: string) => ['git', projectId, 'status'] as const,
  gitDiff: (projectId: string, staged: boolean, path?: string) =>
    ['git', projectId, 'diff', staged, path ?? ''] as const,
  gitBranches: (projectId: string) => ['git', projectId, 'branches'] as const,
  githubConnections: ['github', 'connections'] as const,
  githubRepos: (connectionId: string) => ['github', 'connections', connectionId, 'repos'] as const,
  plugins: (params: { q?: string; kind?: string; page?: string }) => ['plugins', params] as const,
  pricing: ['pricing'] as const,
  usageCredit: ['usage', 'credit'] as const,
  usageMe: (days = 30) => ['usage', 'me', days] as const,
  usageHistory: (params: Record<string, unknown>) => ['usage', 'history', params] as const,
  adminDashboard: ['admin', 'dashboard'] as const,
  adminUsers: (params: Record<string, unknown>) => ['admin', 'users', params] as const,
  adminUser: (userId: string) => ['admin', 'users', userId] as const,
  adminUserActivity: (userId: string) => ['admin', 'users', userId, 'activity'] as const,
  adminUserPayments: (userId: string) => ['admin', 'users', userId, 'payments'] as const,
  adminUserProjects: (userId: string, params: Record<string, unknown>) =>
    ['admin', 'users', userId, 'projects', params] as const,
  adminUserSessions: (userId: string, params: Record<string, unknown>) =>
    ['admin', 'users', userId, 'sessions', params] as const,
  adminUserSession: (userId: string, sessionId: string) =>
    ['admin', 'users', userId, 'sessions', sessionId] as const,
  adminUserSessionEvents: (userId: string, sessionId: string) =>
    ['admin', 'users', userId, 'sessions', sessionId, 'events'] as const,
  departments: ['departments'] as const,
  adminWorkspaces: (params: Record<string, unknown>) => ['admin', 'workspaces', params] as const,
  adminUsage: (params: Record<string, unknown>) => ['admin', 'usage', params] as const,
  adminAuditLogs: (params: Record<string, unknown>) => ['admin', 'audit-logs', params] as const,
};
