import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, GitBranch, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { projectsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ProjectOut } from '@/api/types';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { CopyId } from '@/components/shared/CopyId';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatRelativeTime } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { ProjectFormDialog } from './ProjectFormDialog';

export function ProjectsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectOut | null>(null);
  const [deleting, setDeleting] = useState<ProjectOut | null>(null);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects({ limit: 100, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 100, offset: 0 }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => projectsApi.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      addToast({
        title: 'Project deleted',
        description: 'Project files were moved to your workspace .trash directory.',
        variant: 'success',
      });
      setDeleting(null);
    },
    onError: (err) => {
      addToast({
        title: 'Could not delete project',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  return (
    <div className="stagger mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight"><span className="text-aurora">Projects</span></h1>
          <p className="text-sm text-muted-foreground">
            Manage your workspace projects and open them in the IDE.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New project
        </Button>
      </div>

      {projectsQuery.isPending ? (
        <LoadingState label="Loading projects…" />
      ) : projectsQuery.error ? (
        <ErrorState error={projectsQuery.error} onRetry={() => void projectsQuery.refetch()} />
      ) : projectsQuery.data.items.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-8 w-8" />}
          title="No projects yet"
          description="Create a project to start editing files, running terminal commands, and collaborating with Claude Code."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New project
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projectsQuery.data.items.map((project) => (
            <Card key={project.id} className="flex flex-col justify-between">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="truncate">
                      <Link
                        to={`/projects/${project.id}`}
                        className="hover:text-primary hover:underline"
                      >
                        {project.name}
                      </Link>
                    </CardTitle>
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{project.slug}</span>
                      <CopyId id={project.id} />
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${project.name}`}
                      onClick={() => setEditing(project)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${project.name}`}
                      onClick={() => setDeleting(project)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {project.description && (
                  <CardDescription className="line-clamp-2 pt-1">
                    {project.description}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2 pt-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {project.repository ? (
                    <Badge variant="outline" className="gap-1 font-mono text-[11px]">
                      <GitBranch className="h-3 w-3" />
                      {project.repository.full_name}
                    </Badge>
                  ) : (
                    <span>Updated {formatRelativeTime(project.updated_at)}</span>
                  )}
                </div>
                <Button asChild size="xs" variant="secondary">
                  <Link to={`/projects/${project.id}`}>Open IDE</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ProjectFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={(created) => navigate(`/projects/${created.id}`)}
      />

      <ProjectFormDialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        project={editing}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete project "${deleting?.name ?? ''}"?`}
        description="This removes the project record and moves its directory to your workspace .trash folder (recoverable by an administrator)."
        confirmLabel="Delete project"
        destructive
        requireText={deleting?.name}
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleting) deleteMutation.mutate(deleting.id);
        }}
      />
    </div>
  );
}
