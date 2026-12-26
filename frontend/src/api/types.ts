import type { components } from './schema';

export type ApprovalDecision = components['schemas']['ApprovalDecision'];
export type ApprovalOut = components['schemas']['ApprovalOut'];
export type ApprovalStatus = components['schemas']['ApprovalStatus'];
export type AuditLogOut = components['schemas']['AuditLogOut'];
export type BackupOut = components['schemas']['BackupOut'];
export type BranchIn = components['schemas']['BranchIn'];
export type ClaudeEligibilityStatus = components['schemas']['ClaudeEligibilityStatus'];
export type CommitIn = components['schemas']['CommitIn'];
export type DepartmentCreate = components['schemas']['DepartmentCreate'];
export type DepartmentOut = components['schemas']['DepartmentOut'];
export type DeviceOut = components['schemas']['DeviceOut'];
export type DeviceRegisterIn = components['schemas']['DeviceRegisterIn'];
export type DeviceTokenOut = components['schemas']['DeviceTokenOut'];
export type DeviceTokenRequest = components['schemas']['DeviceTokenRequest'];
export type DevTokenRequest = components['schemas']['DevTokenRequest'];
export type ErrorDetail = components['schemas']['ErrorDetail'];
export type ErrorResponse = components['schemas']['ErrorResponse'];
export type FileCreate = components['schemas']['FileCreate'];
export type FileRename = components['schemas']['FileRename'];
export type FileWrite = components['schemas']['FileWrite'];
export type InstallationIn = components['schemas']['InstallationIn'];
export type LinkRepositoryIn = components['schemas']['LinkRepositoryIn'];
export type MeOut = components['schemas']['MeOut'];
export type Message = components['schemas']['Message'];
export type MessageAccepted = components['schemas']['MessageAccepted'];
export type MessageCreate = components['schemas']['MessageCreate'];
export type ProfileUpdate = components['schemas']['ProfileUpdate'];
export type ProjectCreate = components['schemas']['ProjectCreate'];
export type ProjectOut = components['schemas']['ProjectOut'];
export type ProjectUpdate = components['schemas']['ProjectUpdate'];
export type PullRequestIn = components['schemas']['PullRequestIn'];
export type PushIn = components['schemas']['PushIn'];
export type RegisterRequest = components['schemas']['RegisterRequest'];
export type RepositoryOut = components['schemas']['RepositoryOut'];
export type RoleName = components['schemas']['RoleName'];
export type SessionCreate = components['schemas']['SessionCreate'];
export type SessionEventOut = components['schemas']['SessionEventOut'];
export type SessionOut = components['schemas']['SessionOut'];
export type SessionStatus = components['schemas']['SessionStatus'];
export type SessionUpdate = components['schemas']['SessionUpdate'];
export type TokenOut = components['schemas']['TokenOut'];
export type UsageRecordOut = components['schemas']['UsageRecordOut'];
export type UserCreate = components['schemas']['UserCreate'];
export type UserOut = components['schemas']['UserOut'];
export type UserUpdate = components['schemas']['UserUpdate'];
export type WorkspaceLimitsUpdate = components['schemas']['WorkspaceLimitsUpdate'];
export type WorkspaceOut = components['schemas']['WorkspaceOut'];
export type WorkspaceStatusOut = components['schemas']['WorkspaceStatusOut'];

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

// Free-form response shapes confirmed against backend/app/api/v1/* and services
export interface FileNode {
  path: string;
  name: string;
  type: 'file' | 'directory';
  size: number;
  modified_at: string;
  etag?: string | null;
  mime_type?: string | null;
  children?: FileNode[];
}

export interface FileTreeResponse {
  root: FileNode;
  truncated: boolean;
  entries: number;
}

export interface FileContentResponse {
  path: string;
  content: string;
  etag: string;
  size: number;
  encoding: string;
}

export interface FileSearchMatch {
  path: string;
  line: number | null;
  preview: string;
  match: 'filename' | 'content';
}

export interface FileSearchResponse {
  results: FileSearchMatch[];
  truncated: boolean;
  files_scanned: number;
}

export interface GitFileStatus {
  status: string;
  path: string;
}

export interface GitStatusResponse {
  branch: string;
  tracking: string;
  files: GitFileStatus[];
  clean: boolean;
  /** Missing on servers before change counts. */
  additions?: number;
  deletions?: number;
}

export interface GitDiffResponse {
  diff: string;
  truncated: boolean;
}

export interface GitLocalBranch {
  name: string;
  current: boolean;
}

export interface GitBranchesResponse {
  local: GitLocalBranch[];
  remote: string[];
}

export interface GitCommitResponse {
  sha: string;
}

export interface GitPushResponse {
  branch: string;
  pushed: boolean;
}

export interface GitHubConnection {
  id: string;
  installation_id: string;
  account: string;
}

export interface GitHubRepository {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string | null;
  description: string | null;
}

export interface PullRequestResponse {
  number: number;
  url: string;
  state: string;
}

export interface UsageTotals {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  api_requests: number;
  estimated_cost_usd: string;
}

export interface UsageBudget {
  monthly_budget_usd: string;
  month_to_date_estimated_usd: string;
  used_ratio: number;
  exceeded: boolean;
}

export interface UsageDailyPoint extends UsageTotals {
  day: string;
}

export interface CreditOut {
  credit_balance_usd: string;
  exhausted: boolean;
}

export interface UsageSummaryTyped {
  credit_balance_usd: string;
  today: UsageTotals;
  month_to_date: UsageTotals;
  budget: UsageBudget;
  daily: UsageDailyPoint[];
  cost_note: string;
}

export interface AdminUsageByUser extends UsageTotals {
  user_id: string;
  username: string;
  display_name: string;
}

export interface AdminUsageByModel extends UsageTotals {
  model: string;
}

export interface AdminUsageResponse {
  since: string;
  totals: UsageTotals;
  by_user: AdminUsageByUser[];
  by_model: AdminUsageByModel[];
  daily: UsageDailyPoint[];
  cost_note: string;
}

export interface RuntimeWorkerInfo {
  name: string;
  status: string;
  isolation_level: string;
  last_heartbeat_at: string | null;
}

export interface AdminDashboardResponse {
  users: { total: number; active: number };
  workspaces: Record<string, number>;
  sessions: Record<string, number>;
  active_sessions: number;
  runtime: {
    running_instances: number;
    provider: string;
    isolation_level: string;
    isolation_required: boolean;
    workers: RuntimeWorkerInfo[];
  };
  usage: {
    today: UsageTotals;
    month_to_date: UsageTotals;
  };
  gateway: {
    ok?: boolean;
    status?: string;
    detail?: string;
    [key: string]: unknown;
  };
}

export type PermissionCode =
  | 'coding:use'
  | 'local:sessions'
  | 'users:read'
  | 'users:write'
  | 'roles:assign'
  | 'workspaces:read_all'
  | 'workspaces:manage'
  | 'usage:read_all'
  | 'admin:dashboard'
  | 'audit:read'
  | 'runtime:manage';
