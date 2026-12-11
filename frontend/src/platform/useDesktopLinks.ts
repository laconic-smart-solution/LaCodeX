import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { sessionsApi } from '@/api/endpoints';
import { useUiStore } from '@/stores/ui';
import { getDesktop } from './desktop';

/** Opens laconic:// links handed over by the desktop app. */
export function useDesktopLinks(): void {
  const navigate = useNavigate();
  useEffect(
    () =>
      getDesktop()?.onOpenLink((link) => {
        if (link.kind === 'projects') {
          void navigate(`/projects/${link.id}`);
          return;
        }
        sessionsApi
          .get(link.id)
          .then((s) => navigate(`/projects/${s.project_id}?session=${s.id}`))
          .catch(() =>
            useUiStore.getState().addToast({
              title: 'Could not open that session',
              description: 'It may have been removed, or it belongs to someone else.',
              variant: 'warning',
            }),
          );
      }),
    [navigate],
  );
}
