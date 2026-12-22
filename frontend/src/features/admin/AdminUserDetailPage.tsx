import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { adminApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ProjectOut, SessionOut } from '@/api/types';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatEstimatedUsd, formatShortDate } from '@/lib/utils';

const PAGE_SIZE = 25;

export function AdminUserDetailPage() {
  const { userId = '' } = useParams();
  const navigate = useNavigate();
  const [projectOffset, setProjectOffset] = useState(0);
  const [sessionOffset, setSessionOffset] = useState(0);

  const userQuery = useQuery({
    queryKey: queryKeys.adminUser(userId),
    queryFn: () => adminApi.user(userId),
    enabled: Boolean(userId),
  });
  const activityQuery = useQuery({
    queryKey: queryKeys.adminUserActivity(userId),
    queryFn: () => adminApi.userActivity(userId),
    enabled: Boolean(userId),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.adminUserProjects(userId, { limit: PAGE_SIZE, offset: projectOffset }),
    queryFn: () => adminApi.userProjects(userId, { limit: PAGE_SIZE, offset: projectOffset }),
    enabled: Boolean(userId),
  });
  const sessionsQuery = useQuery({
    queryKey: queryKeys.adminUserSessions(userId, { limit: PAGE_SIZE, offset: sessionOffset }),
    queryFn: () => adminApi.userSessions(userId, { limit: PAGE_SIZE, offset: sessionOffset }),
    enabled: Boolean(userId),
  });

  const projectColumns: ColumnDef<ProjectOut>[] = [
    {
      key: 'name',
      header: 'Project',
      cell: (project) => (
        <div>
          <div className="font-medium text-foreground">{project.name}</div>
          <div className="font-mono text-xs text-muted-foreground">{project.slug}</div>
        </div>
      ),
    },
    {
      key: 'repo',
      header: 'Repository',
      cell: (project) =>
        project.repository ? (
          <span className="text-xs">{project.repository.full_name}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: 'updated',
      header: 'Updated',
      cell: (project) => <span className="text-xs text-muted-foreground">{formatShortDate(project.updated_at)}</span>,
    },
  ];

  const sessionColumns: ColumnDef<SessionOut>[] = [
    {
      key: 'title',
      header: 'Session',
      cell: (session) => (
        <div>
          <div className="font-medium text-foreground">{session.title}</div>
          <div className="text-xs text-muted-foreground">
            {session.location === 'local' ? 'On this computer' : 'Server'} · {session.model}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (session) => <StatusBadge status={session.status} />,
    },
    {
      key: 'turns',
      header: 'Turns',
      cell: (session) => <span className="font-mono text-xs">{session.turn_count}</span>,
    },
    {
      key: 'cost',
      header: 'Estimated cost',
      cell: (session) => (
        <span className="font-mono text-xs">{formatEstimatedUsd(session.estimated_cost_usd)} est.</span>
      ),
    },
    {
      key: 'activity',
      header: 'Last activity',
      cell: (session) => (
        <span className="text-xs text-muted-foreground">{formatShortDate(session.last_activity_at)}</span>
      ),
    },
    {
      key: 'chat',
      header: '',
      cell: (session) => (
        <Button
          variant="outline"
          size="xs"
          onClick={(event) => {
            event.stopPropagation();
            navigate(`/admin/users/${userId}/sessions/${session.id}`);
          }}
        >
          View chat
        </Button>
      ),
    },
  ];

  if (userQuery.isPending) return <LoadingState label="Loading user…" />;
  if (userQuery.error || !userQuery.data) {
    return <ErrorState error={userQuery.error} title="Could not load this user" onRetry={() => void userQuery.refetch()} />;
  }

  const user = userQuery.data;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/admin/users" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" />
            Users
          </Link>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{user.display_name}</h1>
          <p className="text-sm text-muted-foreground">
            @{user.username} · {user.email}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {user.roles.map((role) => (
            <Badge key={role} variant="secondary">
              {role}
            </Badge>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Projects</CardDescription>
            <CardTitle className="text-2xl">{activityQuery.data?.project_count ?? '—'}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Sessions</CardDescription>
            <CardTitle className="text-2xl">{activityQuery.data?.session_count ?? '—'}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Estimated cost</CardDescription>
            <CardTitle className="text-2xl">
              {activityQuery.data ? `${formatEstimatedUsd(activityQuery.data.estimated_cost_usd)} est.` : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Projects</CardTitle>
          <CardDescription>Projects owned by this user.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={projectColumns}
            items={projectsQuery.data?.items ?? []}
            total={projectsQuery.data?.total ?? 0}
            limit={PAGE_SIZE}
            offset={projectOffset}
            onPageChange={setProjectOffset}
            getRowKey={(project) => project.id}
            isLoading={projectsQuery.isPending}
            error={projectsQuery.error}
            onRetry={() => void projectsQuery.refetch()}
            emptyTitle="No projects"
            emptyDescription="This user has not created a project."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Sessions</CardTitle>
          <CardDescription>Each session shows its own estimated cost. Open a chat to read it.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={sessionColumns}
            items={sessionsQuery.data?.items ?? []}
            total={sessionsQuery.data?.total ?? 0}
            limit={PAGE_SIZE}
            offset={sessionOffset}
            onPageChange={setSessionOffset}
            getRowKey={(session) => session.id}
            isLoading={sessionsQuery.isPending}
            error={sessionsQuery.error}
            onRetry={() => void sessionsQuery.refetch()}
            onRowClick={(session) => navigate(`/admin/users/${userId}/sessions/${session.id}`)}
            emptyTitle="No sessions"
            emptyDescription="This user has not started a session."
          />
        </CardContent>
      </Card>
    </div>
  );
}
