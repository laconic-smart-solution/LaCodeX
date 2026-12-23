import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cloud,
  CreditCard,
  Download,
  Laptop,
  type LucideIcon,
  LogOut,
  Moon,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Shield,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { projectsApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { PermissionCode, SessionOut } from '@/api/types';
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
import { SessionActionsMenu } from '@/components/shared/SessionActionsMenu';
import { useI18n } from '@/i18n';
import { loadSessionPrefs, saveSessionPrefs, toggleId, type SessionPrefs } from '@/lib/sessionPrefs';
import { cn } from '@/lib/utils';
import { installationGuideUrl, openExternalLink, pricingUrl } from '@/lib/externalLinks';
import { getDesktop } from '@/platform/desktop';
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
  onPluginsBlocked?: () => void;
}

const SESSIONS_SHOWN = 24;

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

function sessionHref(session: SessionOut): string {
  if (session.location === 'local') return `/local/${session.id}`;
  return session.project_id ? `/projects/${session.project_id}?session=${session.id}` : '/projects';
}

function NavRow({
  item,
  collapsed,
  onPluginsBlocked,
}: {
  item: NavItem;
  collapsed: boolean;
  onPluginsBlocked?: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={collapsed ? item.label : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={({ isActive }) => cn(ROW, isActive ? ROW_ACTIVE : ROW_IDLE)}
      onClick={(event) => {
        if (item.to === '/plugins' && !getDesktop()) {
          event.preventDefault();
          onPluginsBlocked?.();
        }
      }}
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
  const { user } = useAuth();
  const location = useLocation();
  const desktop = Boolean(getDesktop());
  const workspaceMode = useUiStore((s) => s.workspaceMode);
  const selected = new URLSearchParams(location.search).get('session');
  const localMatch = /^\/local\/([^/]+)/.exec(location.pathname)?.[1] ?? null;
  const [showAll, setShowAll] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [prefs, setPrefs] = useState<SessionPrefs>(() => loadSessionPrefs(user?.id ?? ''));

  const updatePrefs = (next: SessionPrefs) => {
    setPrefs(next);
    if (user?.id) saveSessionPrefs(user.id, next);
  };

  const projects = useQuery({
    queryKey: queryKeys.projects({ limit: 100, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 100, offset: 0 }),
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions({ limit: 200, offset: 0 }),
    queryFn: () => sessionsApi.list({ limit: 200, offset: 0 }),
    refetchInterval: 20_000,
  });

  const projectName = useMemo(() => {
    const names = new Map<string, string>();
    for (const project of projects.data?.items ?? []) names.set(project.id, project.name);
    return names;
  }, [projects.data]);

  const recents = useMemo(() => {
    const split = desktop && canLocal;
    return [...(sessions.data?.items ?? [])]
      .filter((session) => {
        if (!split) return true;
        return workspaceMode === 'local' ? session.location === 'local' : session.location !== 'local';
      })
      .filter((session) =>
        showArchived ? prefs.archived.includes(session.id) : !prefs.archived.includes(session.id),
      )
      .sort((a, b) => activity(b).localeCompare(activity(a)));
  }, [sessions.data, desktop, canLocal, workspaceMode, showArchived, prefs.archived]);

  if (projects.isPending || sessions.isPending) {
    return <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('sidebar.loadingSessions')}</p>;
  }
  if (projects.error || sessions.error) {
    return <p className="px-2.5 py-2 text-xs text-muted-foreground">{t('sidebar.loadSessionsFailed')}</p>;
  }

  const pinned = recents.filter((session) => prefs.pinned.includes(session.id));
  const unpinned = recents.filter((session) => !prefs.pinned.includes(session.id));
  const shown = showAll ? unpinned : unpinned.slice(0, SESSIONS_SHOWN);
  const sectionNames = prefs.sections.filter((section) =>
    shown.some((session) => prefs.sectionOf[session.id] === section),
  );
  const loose = shown.filter((session) => !prefs.sectionOf[session.id]);
  const archivedCount = (sessions.data?.items ?? []).filter((session) => prefs.archived.includes(session.id)).length;

  const renderSession = (session: SessionOut) => {
    const active =
      session.location === 'local' ? localMatch === session.id : selected === session.id;
    const subtitle =
      session.location === 'local'
        ? session.local_folder || t('sidebar.localSession')
        : (session.project_id && projectName.get(session.project_id)) || '';
    const unread = prefs.unread.includes(session.id);
    return (
      <li key={session.id} className="group relative">
        <Link
          to={sessionHref(session)}
          aria-current={active ? 'page' : undefined}
          className={cn(ROW, 'h-auto min-h-8 py-1.5 pr-8', active ? ROW_ACTIVE : ROW_IDLE)}
          onClick={() => {
            if (prefs.unread.includes(session.id)) {
              updatePrefs({ ...prefs, unread: toggleId(prefs.unread, session.id, false) });
            }
          }}
        >
          {session.location === 'local' && !(desktop && canLocal) && (
            <Laptop className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
          )}
          {prefs.pinned.includes(session.id) && (
            <Pin className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate text-foreground', unread && 'font-semibold')}>
              {session.title || t('sidebar.untitled')}
            </span>
            {subtitle && (
              <span className="block truncate text-[11px] text-muted-foreground">{subtitle}</span>
            )}
          </span>
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full group-hover:opacity-0',
              unread ? 'bg-primary' : statusDot(session.status),
            )}
            title={session.status}
            aria-hidden="true"
          />
        </Link>
        <div className="absolute right-1 top-1.5">
          <SessionActionsMenu
            session={session}
            prefs={prefs}
            projects={projects.data?.items ?? []}
            onPrefs={updatePrefs}
          />
        </div>
      </li>
    );
  };

  return (
    <div aria-label={t('sidebar.projectsAndSessions')} role="group">
      {pinned.length > 0 && (
        <>
          <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
            {t('sidebar.pinned')}
          </div>
          <ul className="space-y-0.5">{pinned.map(renderSession)}</ul>
        </>
      )}
      <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
        {showArchived ? t('sidebar.archived') : t('sidebar.recents')}
      </div>
      <ul className="space-y-0.5">
        {sectionNames.map((section) => (
          <li key={section}>
            <div className="px-2.5 pb-0.5 pt-1.5 text-[11px] text-muted-foreground">{section}</div>
            <ul className="space-y-0.5">
              {shown.filter((session) => prefs.sectionOf[session.id] === section).map(renderSession)}
            </ul>
          </li>
        ))}
        {loose.map(renderSession)}
        {recents.length === 0 && canLocal && (!desktop || workspaceMode === 'local') && (
          <li>
            <button type="button" onClick={onNewLocalSession} className={cn(ROW, ROW_IDLE)}>
              {t('sidebar.startLocalInline')}
            </button>
          </li>
        )}
        {unpinned.length > shown.length && (
          <li>
            <button type="button" onClick={() => setShowAll(true)} className={cn(ROW, ROW_IDLE)}>
              {t('sidebar.showMore', { count: unpinned.length - shown.length })}
            </button>
          </li>
        )}
        {archivedCount > 0 && (
          <li>
            <button type="button" onClick={() => setShowArchived((value) => !value)} className={cn(ROW, ROW_IDLE)}>
              {showArchived ? t('sidebar.hideArchived') : t('sidebar.showArchived')}
            </button>
          </li>
        )}
      </ul>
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
  onPluginsBlocked,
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
  const desktop = Boolean(getDesktop());
  const workspaceMode = useUiStore((s) => s.workspaceMode);
  const setWorkspaceMode = useUiStore((s) => s.setWorkspaceMode);
  const splitModes = desktop && canLocal;
  const guideUrl = installationGuideUrl();
  const priceUrl = pricingUrl();
  const [localDialogOpen, setLocalDialogOpen] = useState(false);
  const [update, setUpdate] = useState<{ state: string; build: number } | null>(null);

  useEffect(() => {
    const updates = getDesktop()?.updates;
    if (!updates) return;
    void updates.status().then((next) => setUpdate(next));
    return updates.onStatus((next) => setUpdate(next));
  }, []);
  // Open for people whose job is administration; developers-with-admin open it when needed.
  const [adminToggled, setAdminToggled] = useState<boolean | null>(null);
  const adminOpen = adminToggled ?? (!canCode || location.pathname.startsWith('/admin'));

  const startSession = () => {
    if (splitModes && workspaceMode === 'local') {
      setLocalDialogOpen(true);
      return;
    }
    navigate('/');
  };

  const chooseMode = (mode: 'cloud' | 'local') => {
    setWorkspaceMode(mode);
    if (mode === 'cloud' && location.pathname.startsWith('/local/')) navigate('/');
  };

  return (
    <aside
      aria-label={t('nav.main')}
      className={cn(
        'relative z-10 flex shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
        collapsed ? 'w-14' : 'w-[260px]',
      )}
    >
      <div className={cn('flex h-12 items-center gap-1 px-2', collapsed && 'justify-center')}>
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <PanelLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        {!collapsed && (
          <Link to="/" className="min-w-0 flex-1 truncate px-1 text-[13px] font-medium text-foreground">
            Laconic AI
          </Link>
        )}
      </div>

      <nav className="space-y-0.5 px-2">
        {splitModes && (
          <div
            role="tablist"
            aria-label={t('nav.workspaceMode')}
            className={cn(
              'mb-1 grid gap-0.5 rounded-lg bg-muted p-0.5',
              collapsed ? 'grid-cols-1' : 'grid-cols-2',
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={workspaceMode === 'cloud'}
              title={t('nav.cloud')}
              onClick={() => chooseMode('cloud')}
              className={cn(
                'flex h-8 items-center justify-center gap-1.5 rounded-md text-[12px] font-medium transition-colors',
                workspaceMode === 'cloud'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {!collapsed && t('nav.cloud')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workspaceMode === 'local'}
              title={t('nav.onThisComputer')}
              onClick={() => chooseMode('local')}
              className={cn(
                'flex h-8 items-center justify-center gap-1.5 rounded-md text-[12px] font-medium transition-colors',
                workspaceMode === 'local'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate">{t('nav.onThisComputer')}</span>}
            </button>
          </div>
        )}
        {canCode && (
          <button
            type="button"
            onClick={() => void startSession()}
            aria-label={splitModes && workspaceMode === 'local' ? t('nav.newLocalAria') : t('nav.newSession')}
            title={collapsed ? t('nav.newSession') : undefined}
            className={cn(ROW, 'text-foreground hover:bg-accent')}
          >
            {splitModes && workspaceMode === 'local' ? (
              <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            {!collapsed && (splitModes && workspaceMode === 'local' ? t('nav.onThisComputer') : t('nav.newSession'))}
          </button>
        )}
        {canLocal && !splitModes && (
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
          <NavRow key={item.to} item={item} collapsed={collapsed} onPluginsBlocked={onPluginsBlocked} />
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
            key={user?.id ?? 'anon'}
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
        {desktop && (update?.state === 'ready' || update?.state === 'installing') && (
          <button
            type="button"
            disabled={update.state === 'installing'}
            title={
              update.state === 'installing'
                ? t('update.installingHint')
                : t('update.readyHint', { build: update.build })
            }
            aria-label={
              update.state === 'installing'
                ? t('update.installingHint')
                : t('update.readyHint', { build: update.build })
            }
            onClick={() => {
              setUpdate({ ...update, state: 'installing' });
              void getDesktop()?.updates?.apply();
            }}
            className="shrink-0 rounded-full bg-primary px-2.5 py-1 text-[12px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-80"
          >
            {update.state === 'installing' ? t('update.installing') : t('update.action')}
          </button>
        )}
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
              {guideUrl && (
                <DropdownMenuItem onSelect={() => openExternalLink(guideUrl)}>
                  <BookOpen className="h-4 w-4" />
                  {t('nav.installationGuide')}
                </DropdownMenuItem>
              )}
              {priceUrl && (
                <DropdownMenuItem onSelect={() => openExternalLink(priceUrl)}>
                  <CreditCard className="h-4 w-4" />
                  {t('nav.pricing')}
                </DropdownMenuItem>
              )}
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
