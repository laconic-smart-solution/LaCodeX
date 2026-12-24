import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Laptop } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { checkCredit, isCreditError } from '@/features/usage/credit';
import { projectsApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/auth/AuthProvider';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { SelectNative } from '@/components/ui/select-native';
import { Textarea } from '@/components/ui/textarea';
import { NewLocalSessionDialog } from '@/features/local/NewLocalSessionDialog';
import { useI18n } from '@/i18n';
import { getDesktop } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';

const DEFAULT_MODEL = 'claude-sonnet-5-5';

export function ClaudeHomePage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const canCode = can('coding:use');
  const canLocal = can('local:sessions') && Boolean(getDesktop());
  const [prompt, setPrompt] = useState('');
  const [projectId, setProjectId] = useState('');
  const [localOpen, setLocalOpen] = useState(false);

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
        model: DEFAULT_MODEL,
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

  if (!canCode) {
    if (can('admin:dashboard')) return <Navigate to="/admin" replace />;
    return <Navigate to="/usage" replace />;
  }

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!prompt.trim() || !selectedProjectId || start.isPending) return;
    start.mutate();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-10">
        <h1 className="text-center text-[28px] font-medium tracking-tight text-foreground">
          {t('home.ask')}
        </h1>
        <p className="mt-2 max-w-md text-center text-sm text-muted-foreground">{t('home.askBody')}</p>

        <form onSubmit={submit} className="mt-8 w-full max-w-2xl">
          {projects.isPending ? (
            <LoadingState label={t('home.loading')} />
          ) : projects.error ? (
            <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
          ) : projectOptions.length === 0 ? (
            <div className="rounded-3xl border border-border bg-card px-5 py-6 text-center">
              <p className="text-sm text-muted-foreground">{t('home.noProjects')}</p>
              <Button asChild className="mt-4">
                <Link to="/projects">{t('home.createProject')}</Link>
              </Button>
            </div>
          ) : (
            <div className="rounded-3xl border border-border bg-card p-3 shadow-[0_12px_40px_-24px_rgb(0_0_0/0.55)]">
              <Textarea
                aria-label="Prompt message"
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Ask anything… (Enter to send, Shift+Enter for newline)"
                className="min-h-[72px] resize-none border-0 bg-transparent px-2 text-[15px] shadow-none focus-visible:shadow-none focus-visible:outline-none"
              />
              <div className="mt-1 flex flex-wrap items-center gap-2 px-1">
                <label className="sr-only" htmlFor="home-project">
                  {t('home.project')}
                </label>
                <SelectNative
                  id="home-project"
                  aria-label={t('home.project')}
                  value={selectedProjectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="h-8 max-w-[220px] text-xs"
                >
                  {projectOptions.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </SelectNative>
                {canLocal && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setLocalOpen(true)}>
                    <Laptop className="h-3.5 w-3.5" />
                    {t('nav.onThisComputer')}
                  </Button>
                )}
                <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
                  claude-sonnet-5-5
                </span>
                <Button
                  type="submit"
                  size="icon"
                  className="h-8 w-8 rounded-full"
                  aria-label="Send message"
                  disabled={!prompt.trim() || start.isPending}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </form>
      </div>
      {canLocal && <NewLocalSessionDialog open={localOpen} onOpenChange={setLocalOpen} />}
    </div>
  );
}
