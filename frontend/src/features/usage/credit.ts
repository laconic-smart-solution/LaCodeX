import { usageApi } from '@/api/endpoints';
import { isApiError } from '@/api/client';
import { useUiStore } from '@/stores/ui';

export const CREDIT_EXHAUSTED = 'CREDIT_EXHAUSTED';

export function isCreditError(err: unknown): boolean {
  return isApiError(err) && err.code === CREDIT_EXHAUSTED;
}

/** Opens the top-up popup and returns false when the signed-in user has no credit left. */
export async function checkCredit(): Promise<boolean> {
  try {
    const credit = await usageApi.credit();
    if (!credit.exhausted) return true;
    useUiStore.getState().setTopUpOpen(true);
    return false;
  } catch {
    // The server checks credit again on every message, so a failed lookup must not block sending.
    return true;
  }
}
