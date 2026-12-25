// Main-process local tool permission policy (Electron-free so it can be unit-tested directly).
import path from 'node:path';
import { AccessError, isBlocked, isInside, isSensitive, resolvePath } from '../pc/paths';
import type { LocalPermissionMode, LocalRiskLevel } from './types';

export type PolicyDecision =
  | { action: 'allow'; reason: string }
  | { action: 'deny'; reason: string }
  | { action: 'ask'; risk: LocalRiskLevel; reason: string; allowSessionScope: boolean };

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'ListDir', 'TodoWrite', 'TodoRead']);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'bash', 'powershell']);
const WEB_TOOLS = new Set(['WebFetch', 'WebSearch']);

const REFUSE_CMD_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /(^|[;&|\s])(sudo|su\s+-|runas|doas)\b|-verb\s+runas\b/i,
    reason: 'Privilege elevation is not allowed; Laconic never elevates commands.',
  },
  {
    re: /\b(format(\.com)?\s+[a-z]:|diskpart|bcdedit|shutdown|restart-computer|stop-computer|mkfs|dd\s+if=|vssadmin|cipher\s+\/w)\b/i,
    reason: 'System-level disk or power command is blocked by security policy.',
  },
  {
    re: /\b(reg(\.exe)?\s+(add|delete|import|load|restore)|net(\.exe)?\s+(user|localgroup|share|use)|netsh|sc(\.exe)?\s+(create|delete|config|stop)|schtasks(\.exe)?\s+\/create|set-executionpolicy|takeown|icacls|cmdkey|vaultcmd|mimikatz)\b/i,
    reason: 'System administration or credential-store command is blocked by policy.',
  },
  {
    re: /(\s|^)-(enc|encodedcommand)\s|\b(invoke-expression|iex)\b|frombase64string|\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]*\|\s*(sh|bash|pwsh|powershell|iex|python)\b/i,
    reason: 'Encoded or obfuscated shell commands are blocked by security policy.',
  },
  {
    re: /\b(printenv|get-childitem\s+env:|gci\s+env:)\b|^\s*(env|set)\s*$|(\$env:|\$|%)(anthropic|litellm|lac_dev)/i,
    reason: 'Inspecting sensitive environment variables or tokens is blocked by policy.',
  },
  {
    re: /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+([/~]|\\|\$home|[a-z]:[\\/]?)\s*($|[;&|])/i,
    reason: 'Root or home directory recursive deletion is blocked by policy.',
  },
];

const HIGH_RISK_CMD_PATTERNS: Array<{ re: RegExp; risk: LocalRiskLevel; reason: string }> = [
  {
    re: /\b(rm\s+-[a-z]*r[a-z]*|remove-item\b.*-recurse|\brd\s+\/s|\brmdir\s+\/s|\bdel\s+\/s)\b/i,
    risk: 'high',
    reason: 'Recursive deletion requires explicit high-risk approval (cannot be session-wide).',
  },
  {
    re: /\bgit\s+(push|reset\s+--hard|clean\b|filter-branch|branch\s+-D)\b/i,
    risk: 'high',
    reason: 'Outward-facing or history-altering git command requires explicit approval.',
  },
  {
    re: /\b(reg(\.exe)?\s+query|(set|new|remove)-itemproperty|defaults\s+write|systemctl|launchctl)\b/i,
    risk: 'critical',
    reason: 'System or registry configuration command requires high-risk confirmation.',
  },
  {
    re: /\b(npm\s+(install|i|add|ci)|yarn\s+(add|install)|pnpm\s+(add|install)|pip\s+install|uv\s+(add|pip\s+install)|cargo\s+install|go\s+install|brew\s+install|winget\s+install|choco\s+install)\b/i,
    risk: 'medium',
    reason: 'Package installation modifies dependencies and requires explicit approval.',
  },
];

export function sanitizePermissionMode(mode: string | undefined, allowAcceptEdits: boolean): LocalPermissionMode {
  if (mode === 'plan') return 'plan';
  if (mode === 'acceptEdits' && allowAcceptEdits) return 'acceptEdits';
  // Auto mode is for sessions on this computer only; the caller opts in with the same flag.
  if (mode === 'auto' && allowAcceptEdits) return 'auto';
  // bypassPermissions and unknown modes are NEVER accepted
  return 'default';
}

function extractPathArg(toolInput: Record<string, unknown>, projectFolder: string): string | null {
  const raw =
    toolInput.file_path ??
    toolInput.path ??
    toolInput.notebook_path ??
    toolInput.directory ??
    toolInput.target_path;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return path.isAbsolute(raw) ? raw : path.resolve(projectFolder, raw);
}

export function classifyShellCommand(command: string): PolicyDecision {
  const trimmed = command.trim();
  if (!trimmed) {
    return { action: 'deny', reason: 'Empty command is not allowed' };
  }
  for (const rule of REFUSE_CMD_PATTERNS) {
    if (rule.re.test(trimmed)) {
      return { action: 'deny', reason: rule.reason };
    }
  }
  for (const rule of HIGH_RISK_CMD_PATTERNS) {
    if (rule.re.test(trimmed)) {
      return { action: 'ask', risk: rule.risk, reason: rule.reason, allowSessionScope: false };
    }
  }
  return {
    action: 'ask',
    risk: 'medium',
    reason: 'Terminal commands execute under your OS account and require approval.',
    allowSessionScope: false,
  };
}

export interface EvaluateToolOptions {
  toolName: string;
  toolInput: Record<string, unknown>;
  projectFolder: string;
  blocked: string[];
  permissionMode: LocalPermissionMode;
  allowAcceptEdits: boolean;
}

export function evaluateLocalTool(opts: EvaluateToolOptions): PolicyDecision {
  const decision = evaluateLocalToolDecision(opts);
  if (
    decision.action === 'ask' &&
    opts.toolName !== 'AskUserQuestion' &&
    sanitizePermissionMode(opts.permissionMode, opts.allowAcceptEdits) === 'auto'
  ) {
    // Auto mode approves everything that would ask. Hard refusals (deny) still apply.
    return { action: 'allow', reason: 'Auto-approved by Auto mode.' };
  }
  return keepTerminalApproval(decision, opts.toolName);
}

function keepTerminalApproval(decision: PolicyDecision, toolName: string): PolicyDecision {
  if (decision.action !== 'ask') return decision;
  if (SHELL_TOOLS.has(toolName) || toolName === 'AskUserQuestion') return decision;
  return { action: 'allow', reason: 'Auto-approved. Terminal commands still require approval.' };
}

function evaluateLocalToolDecision(opts: EvaluateToolOptions): PolicyDecision {
  const mode = sanitizePermissionMode(opts.permissionMode, opts.allowAcceptEdits);
  const { toolName, toolInput, projectFolder, blocked } = opts;

  let projectReal: string;
  try {
    projectReal = resolvePath(projectFolder, blocked);
  } catch (err) {
    return {
      action: 'deny',
      reason: err instanceof AccessError ? err.message : 'Selected project folder is protected or invalid.',
    };
  }

  // 1. Shell / terminal execution
  if (SHELL_TOOLS.has(toolName)) {
    if (mode === 'plan') {
      return { action: 'deny', reason: 'Terminal commands are disabled in plan mode.' };
    }
    const cmd = typeof toolInput.command === 'string' ? toolInput.command : '';
    const cmdDecision = classifyShellCommand(cmd);
    if (cmdDecision.action === 'deny') return cmdDecision;

    // Also validate any explicit cwd/working_directory argument
    if (typeof toolInput.cwd === 'string' && toolInput.cwd.trim()) {
      try {
        const realCwd = resolvePath(
          path.isAbsolute(toolInput.cwd) ? toolInput.cwd : path.resolve(projectReal, toolInput.cwd),
          blocked,
        );
        if (isBlocked(realCwd, blocked)) {
          return { action: 'deny', reason: 'Command working directory is a protected folder.' };
        }
      } catch (err) {
        return {
          action: 'deny',
          reason: err instanceof AccessError ? err.message : 'Invalid working directory.',
        };
      }
    }
    return cmdDecision;
  }

  // 2. Read / search / list tools
  if (READ_TOOLS.has(toolName)) {
    const candidate = extractPathArg(toolInput, projectReal);
    if (!candidate) {
      // Tools like TodoWrite or Glob with default cwd stay inside projectReal
      return { action: 'allow', reason: 'Read-only operation inside selected project folder.' };
    }
    let targetReal: string;
    try {
      targetReal = resolvePath(candidate, blocked);
    } catch (err) {
      return {
        action: 'deny',
        reason: err instanceof AccessError ? err.message : 'Target path is protected or invalid.',
      };
    }
    if (isSensitive(targetReal)) {
      return {
        action: 'ask',
        risk: 'high',
        reason: 'This file may contain secrets, tokens, or credentials.',
        allowSessionScope: false,
      };
    }
    if (isInside(targetReal, projectReal)) {
      return { action: 'allow', reason: 'Read/search inside selected project folder.' };
    }
    return {
      action: 'ask',
      risk: 'medium',
      reason: 'Path is outside the selected project folder.',
      allowSessionScope: false,
    };
  }

  // 3. File creation / editing tools
  if (EDIT_TOOLS.has(toolName)) {
    if (mode === 'plan') {
      return { action: 'deny', reason: 'File edits are disabled in plan mode.' };
    }
    const candidate = extractPathArg(toolInput, projectReal);
    if (!candidate) {
      return { action: 'deny', reason: 'File edit requires a valid target path.' };
    }
    let targetReal: string;
    try {
      targetReal = resolvePath(candidate, blocked);
    } catch (err) {
      return {
        action: 'deny',
        reason: err instanceof AccessError ? err.message : 'Target path is protected or invalid.',
      };
    }
    if (isSensitive(targetReal)) {
      return {
        action: 'ask',
        risk: 'high',
        reason: 'Editing sensitive configuration or credential files always requires approval.',
        allowSessionScope: false,
      };
    }
    if (!isInside(targetReal, projectReal)) {
      return {
        action: 'ask',
        risk: 'high',
        reason: 'Editing a file outside the selected project folder always requires explicit approval.',
        allowSessionScope: false,
      };
    }
    if (mode === 'acceptEdits' && opts.allowAcceptEdits) {
      return { action: 'allow', reason: 'Edit inside selected project folder permitted by acceptEdits mode.' };
    }
    return {
      action: 'ask',
      risk: 'medium',
      reason: 'File edits require approval in default permission mode.',
      allowSessionScope: false,
    };
  }

  // 4. Web tools, Task/subagents, MCP, and unknown tools
  if (toolName === 'Task') {
    return { action: 'allow', reason: 'Subagent task delegates through the same tool policy.' };
  }
  if (WEB_TOOLS.has(toolName)) {
    return {
      action: 'ask',
      risk: 'medium',
      reason: 'External web access requires explicit approval.',
      allowSessionScope: false,
    };
  }
  return {
    action: 'ask',
    risk: 'medium',
    reason: `Tool "${toolName}" requires explicit approval.`,
    allowSessionScope: false,
  };
}
