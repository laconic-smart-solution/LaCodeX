import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Laptop,
  type LucideIcon,
  LogOut,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Shield,
  Sun,
  Terminal,
  User as UserIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { projectsApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { PermissionCode, ProjectOut, SessionOut } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NewLocalSessionDialog } from '@/features/local/NewLocalSessionDialog';
import { LanguageMenu } from '@/components/shared/LanguageMenu';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  permission?: PermissionCode;
}

interface SidebarProps {
  mainNav: NavItem[];
  adminNav: NavItem[];
  onOpenSearch: () => void;
  onOpenProfile: () => void;
  onToggleTheme: () => void;
  onSignOut?: () => void;
}

const SESSIONS_SHOWN = 5;

const ROW =
  'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors duration-150 cursor-pointer';
const ROW_IDLE = 'text-muted-foreground hover:bg-accent hover:text-foreground';
const ROW_ACTIVE = 'bg-accent text-foreground';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

function statusDot(status: string): string {
  if (status === 'RUNNING' || status === 'INITIALIZING') return 'bg-primary';
  if (status === 'WAITING_FOR_APPROVAL') return 'bg-amber-500';
  if (status === 'FAILED') return 'bg-red-500';
  return 'bg-transparent';
}

function activity(session: SessionOut): string {
  return session.last_activity_at ?? session.created_at;
}

/** Projects ordered by their latest session (or update), each with its sessions newest first. */
function groupByProject(projects: ProjectOut[], sessions: SessionOut[]) {
  return projects
    .map((project) => {
      const own = sessions
        .filter((s) => s.project_id === project.id)
        .sort((a, b) => activity(b).localeCompare(activity(a)));
      return { project, sessions: own, latest: own[0] ? activity(own[0]) : project.updated_at };
    })
    .sort((a, b) => b.latest.localeCompare(a.latest));
}

function NavRow({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={collapsed ? item.label : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={({ isActive }) => cn(ROW, isActive ? ROW_ACTIVE : ROW_IDLE)}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {!collapsed && <span className="truncate">{item.label}</span>}
    </NavLink>
  );
}

function SessionTree({
  canLocal,
  onNewLocalSession,
}: {
  canLocal: boolean;
  onNewLocalSession: () => void;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const selected = new URLSearchParams(location.search).get('session');
  const localMatch = /^\/local\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});

  const projects = useQuery({
    queryKey: queryKeys.projects({ limit: 100, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 100, offset: 0 }),
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions({ limit: 200, offset: 0 }),
    queryFn: () => sessionsApi.list({ limit: 200, offset: 0 }),
    refetchInterval: 20_000,
  });

  const localSessions = useMemo(
    () =>
      (sessions.data?.items ?? [])
        .filter((s) => s.location === 'local')
        .sort((a, b) => activity(b).localeCompare(activity(a))),
    [sessions.data],
  );

  const groups = useMemo(
    () =>
      groupByProject(
        projects.data?.items ?? [],
        (sessions.data?.items ?? []).filter((s) => s.location !== 'local'),
      ),
    [projects.data, sessions.data],
  );

  if (projects.isPending) {
    return <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('sidebar.loadingSessions')}</p>;
  }
  if (projects.error) {
    return <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('sidebar.loadSessionsFailed')}</p>;
  }

  const localOpen = !closed.__local__;
  const localShown = showAll.__local__ ? localSessions : localSessions.slice(0, SESSIONS_SHOWN);

  return (
    <div aria-label={t('sidebar.projectsAndSessions')} role="group" className="space-y-3">
      {(canLocal || localSessions.length > 0) && (
        <div>
          <div className="group flex items-center">
            <button
              type="button"
              aria-expanded={localOpen}
              onClick={() => setClosed((c) => ({ ...c, __local__: localOpen }))}
              className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Laptop className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">{t('nav.onThisComputer')}</span>
              {localOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
            </button>
            {canLocal && (
              <button
                type="button"
                onClick={onNewLocalSession}
                aria-label={t('sidebar.startLocal')}
                className="rounded-md p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {localOpen && (
            <ul className="space-y-0.5">
              {localShown.map((s) => (
                <li key={s.id}>
                  <Link
                    to={`/local/${s.id}`}
                    aria-current={localMatch === s.id ? 'page' : undefined}
                    className={cn(ROW, localMatch === s.id ? ROW_ACTIVE : ROW_IDLE)}
                  >
                    <Laptop className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{s.title || s.local_folder || t('sidebar.localSession')}</span>
                    <span
                      className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusDot(s.status))}
                      title={s.status}
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
              {localSessions.length === 0 && canLocal && (
                <li>
                  <button
                    type="button"
                    onClick={onNewLocalSession}
                    className={cn(ROW, ROW_IDLE, 'italic')}
                  >
                    {t('sidebar.startLocalInline')}
                  </button>
                </li>
              )}
              {localSessions.length > localShown.length && (
                <li>
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => ({ ...v, __local__: true }))}
                    className={cn(ROW, ROW_IDLE)}
                  >
                    {t('sidebar.showMore', { count: localSessions.length - localShown.length })}
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      {groups.map(({ project, sessions: own }) => {
        const open = !closed[project.id];
        const shown = showAll[project.id] ? own : own.slice(0, SESSIONS_SHOWN);
        return (
          <div key={project.id}>
            <div className="group flex items-center">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setClosed((c) => ({ ...c, [project.id]: open }))}
                className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <span className="truncate">{project.name}</span>
                {open ? (
                  <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
              </button>
              <Link
                to={`/projects/${project.id}?new=1`}
                aria-label={t('sidebar.startInProject', { name: project.name })}
                className="rounded-md p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            {open && (
              <ul className="space-y-0.5">
                {shown.map((s) => (
                  <li key={s.id}>
                    <Link
                      to={`/projects/${project.id}?session=${s.id}`}
                      aria-current={selected === s.id ? 'page' : undefined}
                      className={cn(ROW, selected === s.id ? ROW_ACTIVE : ROW_IDLE)}
                    >
                      <span className="min-w-0 flex-1 truncate">{s.title || t('sidebar.untitled')}</span>
                      <span
                        className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusDot(s.status))}
                        title={s.status}
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ))}
                {own.length === 0 && (
                  <li>
                    <Link to={`/projects/${project.id}`} className={cn(ROW, ROW_IDLE, 'italic')}>
                      {t('sidebar.openProject')}
                    </Link>
                  </li>
                )}
                {own.length > shown.length && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setShowAll((v) => ({ ...v, [project.id]: true }))}
                      className={cn(ROW, ROW_IDLE)}
                    >
                      {t('sidebar.showMore', { count: own.length - shown.length })}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Sidebar({
  mainNav,
  adminNav,
  onOpenSearch,
  onOpenProfile,
  onToggleTheme,
  onSignOut,
}: SidebarProps) {
  const { t } = useI18n();
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const theme = useUiStore((s) => s.theme);
  const canCode = can('coding:use');
  const canLocal = can('local:sessions');
  const [localDialogOpen, setLocalDialogOpen] = useState(false);
  // Open for people whose job is administration; developers-with-admin open it when needed.
  const [adminToggled, setAdminToggled] = useState<boolean | null>(null);
  const adminOpen = adminToggled ?? (!canCode || location.pathname.startsWith('/admin'));

  const startSession = async () => {
    const current = /^\/projects\/([^/]+)/.exec(location.pathname)?.[1];
    if (current) {
      const params = new URLSearchParams(location.search);
      params.set('new', '1');
      navigate({ pathname: location.pathname, search: params.toString() });
      return;
    }
    const latest = await projectsApi.list({ limit: 1, offset: 0 }).catch(() => null);
    const project = latest?.items[0];
    navigate(project ? `/projects/${project.id}?new=1` : '/projects');
  };

  return (
    <aside
      aria-label={t('nav.main')}
      className={cn(
        'relative z-10 flex shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
        collapsed ? 'w-14' : 'w-64',
      )}
    >
      <div className={cn('flex h-12 items-center gap-2 px-2.5', collapsed && 'justify-center')}>
        {!collapsed && (
          <>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Terminal className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 truncate font-display text-[15px] font-semibold tracking-tight">
              Laconic AI
            </span>
          </>
        )}
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <PanelLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav className="space-y-0.5 px-2">
        {canCode && (
          <button
            type="button"
            onClick={() => void startSession()}
            aria-label={t('nav.newSession')}
            title={collapsed ? t('nav.newSession') : undefined}
            className={cn(ROW, 'text-foreground hover:bg-accent')}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed && t('nav.newSession')}
          </button>
        )}
        {canLocal && (
          <button
            type="button"
            onClick={() => setLocalDialogOpen(true)}
            aria-label={t('nav.newLocalAria')}
            title={collapsed ? t('nav.onThisComputer') : undefined}
            className={cn(ROW, ROW_IDLE)}
          >
            <Laptop className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            {!collapsed && t('nav.onThisComputer')}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={t('nav.searchAria')}
          title={collapsed ? t('nav.search') : undefined}
          className={cn(ROW, ROW_IDLE)}
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && (
            <>
              <span className="flex-1 text-left">{t('nav.search')}</span>
              <kbd className="font-mono text-[10px]">Ctrl K</kbd>
            </>
          )}
        </button>
        {mainNav.map((item) => (
          <NavRow key={item.to} item={item} collapsed={collapsed} />
        ))}
        {adminNav.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={adminOpen}
              onClick={() => setAdminToggled(!adminOpen)}
              title={collapsed ? t('nav.administration') : undefined}
              aria-label={t('nav.administration')}
              className={cn(ROW, ROW_IDLE)}
            >
              <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && (
                <>
                  <span className="flex-1 text-left">{t('nav.administration')}</span>
                  {adminOpen ? (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  )}
                </>
              )}
            </button>
            {adminOpen && (
              <div className={cn('space-y-0.5', !collapsed && 'pl-4')}>
                {adminNav.map((item) => (
                  <NavRow key={item.to} item={item} collapsed={collapsed} />
                ))}
              </div>
            )}
          </>
        )}
      </nav>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {canCode && !collapsed && (
          <SessionTree
            canLocal={canLocal}
            onNewLocalSession={() => setLocalDialogOpen(true)}
          />
        )}
      </div>

      <div className="border-t border-border p-2">
        <Link
          to="/download"
          title={t('nav.downloadApp')}
          aria-label={t('nav.downloadApp')}
          className={cn(
            'mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-medium text-foreground hover:bg-accent',
            collapsed && 'justify-center px-1.5',
          )}
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && <span className="truncate">{t('nav.downloadApp')}</span>}
        </Link>
      <div
        className={cn(
          'flex items-center gap-1',
          collapsed && 'flex-col',
        )}
      >
        {user && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t('nav.account', { name: user.display_name })}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1.5 text-left hover:bg-accent cursor-pointer"
            >
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-semibold text-foreground"
                aria-hidden="true"
              >
                {initials(user.display_name)}
              </span>
              {!collapsed && (
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-foreground">
                    {user.display_name}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {user.roles.join(', ')}
                  </span>
                </span>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-60">
              <DropdownMenuLabel>
                <div className="truncate font-semibold text-foreground">{user.display_name}</div>
                <div className="truncate text-[11px] font-normal text-muted-foreground">
                  @{user.username} · {user.roles.join(', ')}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenProfile}>
                <UserIcon className="h-4 w-4" />
                {t('nav.profile')}
              </DropdownMenuItem>
              {onSignOut && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={onSignOut}
                    className="text-destructive focus:text-destructive"
                  >
                    <LogOut className="h-4 w-4" />
                    {t('nav.signOut')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? t('nav.lightTheme') : t('nav.darkTheme')}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <LanguageMenu />
      </div>
      </div>
      {canLocal && (
        <NewLocalSessionDialog open={localDialogOpen} onOpenChange={setLocalDialogOpen} />
      )}
    </aside>
  );
}
