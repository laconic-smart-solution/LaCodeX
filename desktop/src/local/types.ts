export type LocalPermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto';

export type LocalRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface LocalSessionEvent {
  event_id: string;
  session_id: string;
  sequence: number | null;
  type: string;
  data: Record<string, unknown>;
  created_at: string;
  ephemeral?: boolean;
}

export interface LocalApprovalRequest {
  approval_id: string;
  session_id: string;
  tool_name: string;
  tool_use_id?: string | null;
  tool_input: Record<string, unknown>;
  risk_level: LocalRiskLevel;
  reason: string;
  cwd: string;
  expires_at: string;
}

export interface LocalStartConfig {
  sessionId: string;
  projectFolder: string;
  model: string;
  permissionMode: LocalPermissionMode;
  allowAcceptEdits: boolean;
  llmBaseUrl: string;
  deviceToken: string;
  claudeConfigDir: string;
  sdkSessionId?: string | null;
  mcpProxy?: { url: string; username: string; password: string } | null;
}

// Messages between Electron Main Process and Utility Process Agent Host
export type HostToMainMessage =
  | { type: 'ready'; sdkAvailable: boolean; sdkVersion?: string; error?: string }
  | { type: 'event'; event: LocalSessionEvent; persist: boolean }
  | {
      type: 'approval_needed';
      requestId: string;
      toolName: string;
      toolUseId?: string | null;
      toolInput: Record<string, unknown>;
    }
  | { type: 'sdk_session_id'; sdkSessionId: string }
  | { type: 'turn_done'; isError: boolean }
  | { type: 'mcp_auth_open'; requestId: string; url: string }
  | { type: 'mcp_auth_done'; requestId: string; ok: boolean; error?: string }
  | { type: 'fatal'; message: string };

export interface MessageAttachment {
  path: string;
  name: string;
  size: number;
}

export type MainToHostMessage =
  | { type: 'init'; config: LocalStartConfig }
  | { type: 'prompt'; content: string; commandId: string; attachments: MessageAttachment[]; mcpServers: Record<string, unknown> }
  | { type: 'mcp_auth'; requestId: string; serverName: string; mcpServers: Record<string, unknown> }
  | {
      type: 'approval_result';
      requestId: string;
      allow: boolean;
      message?: string;
    }
  | { type: 'set_permission_mode'; mode: LocalPermissionMode }
  | { type: 'set_model'; model: string }
  | { type: 'interrupt' }
  | { type: 'stop' };
