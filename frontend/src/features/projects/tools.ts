/** The fixed panels the right-hand side of a session can open. */
export const TOOL_IDS = ['files', 'search', 'changes', 'terminal', 'preview'] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export function isToolId(id: string): id is ToolId {
  return (TOOL_IDS as readonly string[]).includes(id);
}
