import { useMutation, useQueryClient } from '@tanstack/react-query';
import { sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useI18n } from '@/i18n';
import { useUiStore } from '@/stores/ui';

/** Save another model for a chat; `apply` also tells a chat that is running on this computer. */
export function useSwitchModel(sessionId: string | null | undefined, apply?: (model: string) => Promise<unknown>) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: async (model: string) => {
      const session = await sessionsApi.update(sessionId!, { model });
      // A server from before this feature answers OK but keeps the old model.
      if (session.model !== model) throw new Error(t('model.oldServer'));
      await apply?.(model);
      return session;
    },
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session(session.id), session);
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
    onError: (err) => {
      addToast({
        title: t('model.failed'),
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    },
  });
}
