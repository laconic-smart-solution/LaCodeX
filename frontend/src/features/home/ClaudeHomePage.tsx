import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Folder } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { checkCredit, isCreditError } from '@/features/usage/credit';
import { projectsApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/auth/AuthProvider';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PILL } from '@/features/chat/ModelPicker';
import { DEFAULT_MODEL } from '@/features/chat/models';
import { LocationPicker, NewSessionComposer } from './NewSessionComposer';
import { useI18n } from '@/i18n';
import { getDesktop } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';

export function ClaudeHomePage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const canCode = can('coding:use');
  const canLocal = can('local:sessions') && Boolean(getDesktop()?.localAgent);
  const workspaceMode = useUiStore((s) => s.workspaceMode);
  const location = useLocation();
  const [prompt, setPrompt] = useState(() => (location.state as { draft?: string } | null)?.draft ?? '');
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [projectId, setProjectId] = useState('');

  const projects = useQuery({
    queryKey: queryKeys.projects({ limit: 100, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 100, offset: 0 }),
    enabled: canCode,
  });

  const selectedProjectId = projectId || projects.data?.items[0]?.id || '';

  const start = useMutation({
    mutationFn: async () => {
      const content = prompt.trim();
      if (!content || !selectedProjectId) throw new Error('missing');
      // Check first, so running out of credit does not leave an empty session behind.
      if (!(await checkCredit())) return null;
      const session = await sessionsApi.create({
        location: 'server',
        project_id: selectedProjectId,
        title: content.split('\n')[0]?.slice(0, 80) || null,
        model,
        permission_mode: 'default',
      });
      await sessionsApi.sendMessage(session.id, { content });
      return session;
    },
    onSuccess: (session) => {
      if (!session) return;
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      navigate(`/projects/${selectedProjectId}?session=${session.id}`);
    },
    onError: (err) => {
      if (isCreditError(err)) return;
      addToast({
        title: t('home.startFailed'),
        description: isApiError(err) ? err.message : undefined,
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const projectOptions = useMemo(() => projects.data?.items ?? [], [projects.data]);
  const projectName = projectOptions.find((project) => project.id === selectedProjectId)?.name ?? '';

  if (!canCode) {
    if (can('admin:dashboard')) return <Navigate to="/admin" replace />;
    return <Navigate to="/usage" replace />;
  }

  // In "On this computer" mode a new session starts there.
  if (canLocal && workspaceMode === 'local') return <Navigate to="/local" replace />;

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto px-4 py-10">
      <h1 className="text-center text-[28px] font-medium tracking-tight text-foreground">{t('home.ask')}</h1>
      <div className="mt-8 w-full max-w-2xl">
        {projects.isPending ? (
          <LoadingState label={t('home.loading')} />
        ) : projects.error ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : projectOptions.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card px-5 py-6 text-center">
            <p className="text-sm text-muted-foreground">{t('home.noProjects')}</p>
            <Button asChild className="mt-4">
              <Link to="/projects">{t('home.createProject')}</Link>
            </Button>
          </div>
        ) : (
          <NewSessionComposer
            prompt={prompt}
            onPrompt={setPrompt}
            onSubmit={() => start.mutate()}
            canSubmit={Boolean(prompt.trim() && selectedProjectId) && !start.isPending}
            disabled={start.isPending}
            model={model}
            onModel={setModel}
            choices={
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      disabled={start.isPending}
                      aria-label={`${t('home.project')}: ${projectName}`}
                      className={PILL}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="max-w-48 truncate">{projectName}</span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
                    {projectOptions.map((project) => (
                      <DropdownMenuItem key={project.id} onSelect={() => setProjectId(project.id)}>
                        <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{project.name}</span>
                        {project.id === selectedProjectId && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                {canLocal && <LocationPicker location="cloud" draft={prompt} />}
              </>
            }
          />
        )}
      </div>
    </div>
  );
}
