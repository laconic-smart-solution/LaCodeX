/** Models a person can pick. Keep in step with CLAUDE_ALLOWED_MODELS on the server. */
export const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

/** "claude-sonnet-5-5" as people know it: "Sonnet 5.5". Unknown names stay as they are. */
export function modelLabel(model: string): string {
  const match = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)$/.exec(model);
  if (!match) return model;
  return `${match[1]![0]!.toUpperCase()}${match[1]!.slice(1)} ${match[2]!.replace('-', '.')}`;
}
