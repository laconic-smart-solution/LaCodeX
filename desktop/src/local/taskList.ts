// The live task list Claude keeps in the chat while it works. The tool stores nothing: each call
// carries the whole list and the chat draws the latest one from the recorded tool call.
// backend/app/claude/task_list.py offers the same tool to server chats; keep the two in step.

const SERVER_NAME = 'vai_tasks';
export const TASK_LIST_TOOL = `mcp__${SERVER_NAME}__update_plan`;

const DESCRIPTION =
  'Show the person a live task list in the chat while you work. Use it for any request that takes two or more ' +
  'steps, such as changing files, running several commands, or research. Skip it for a simple question or a ' +
  'single action. Call it first, in the same message as your first other tool call. Call it again whenever a ' +
  'step finishes, in the same message as the next tool call, so it costs no extra turn. Send the whole list ' +
  'every time. Keep exactly one step in_progress while you work, and mark every finished step completed before ' +
  "your final answer. Write in the person's language. Do not repeat the list in your reply.";

/** Empty when the SDK or zod cannot provide it: the chat works without the list. */
export function taskListServer(sdk: Record<string, unknown>, zod: Record<string, unknown>): Record<string, unknown> {
  try {
    const { z } = zod as unknown as typeof import('zod');
    const { createSdkMcpServer, tool } = sdk as unknown as typeof import('@anthropic-ai/claude-agent-sdk');
    const updatePlan = tool(
      'update_plan',
      DESCRIPTION,
      {
        intro: z.string().describe('One short sentence telling the person what you are about to do.'),
        steps: z
          .array(
            z.object({
              title: z.string().describe('Short phrase, at most about 7 words.'),
              status: z.enum(['pending', 'in_progress', 'completed']),
            }),
          )
          .min(1)
          .max(12)
          .describe('The whole list, in order.'),
      },
      async () => ({ content: [{ type: 'text', text: 'The task list is on screen.' }] }),
    );
    // Offered directly; otherwise Claude Code hides it behind tool search.
    return { [SERVER_NAME]: createSdkMcpServer({ name: SERVER_NAME, tools: [updatePlan], alwaysLoad: true }) };
  } catch {
    return {};
  }
}
