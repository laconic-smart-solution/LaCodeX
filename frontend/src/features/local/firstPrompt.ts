import type { PendingAttachment } from '@/features/chat/useAttachments';

export interface FirstPrompt {
  content: string;
  items: PendingAttachment[];
}

/** The message written on the start page, kept until its new session is connected and can send it. */
const waiting = new Map<string, FirstPrompt>();

export function holdFirstPrompt(sessionId: string, prompt: FirstPrompt): void {
  waiting.set(sessionId, prompt);
}

export function peekFirstPrompt(sessionId: string | undefined): FirstPrompt | undefined {
  return sessionId ? waiting.get(sessionId) : undefined;
}

export function takeFirstPrompt(sessionId: string): FirstPrompt | undefined {
  const prompt = waiting.get(sessionId);
  waiting.delete(sessionId);
  return prompt;
}
