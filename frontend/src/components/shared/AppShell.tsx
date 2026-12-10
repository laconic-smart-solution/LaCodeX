import {
  Activity,
  AlertTriangle,
  BarChart3,
  FileSearch,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Shield,
  Sun,
  Terminal,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import type { PermissionCode } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CommandPalette } from '@/components/immersive/CommandPalette';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { CopyId } from './CopyId';
import { ProfileDialog } from './ProfileDialog';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  permission?: PermissionCode;
}

const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Workspace', icon: LayoutDashboard, end: true, permission: 'coding:use' },
  { to: '/projects', label: 'Projects', icon: FolderKanban, permission: 'coding:use' },
  { to: '/usage', label: 'Usage', icon: BarChart3 },
];

const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Overview', icon: Shield, end: true, permission: 'admin:dashboard' },
  { to: '/admin/users', label: 'Users & Depts', icon: Users, permission: 'users:read' },
  {
    to: '/admin/workspaces',
    label: 'Workspaces',
    icon: HardDrive,
    permission: 'workspaces:read_all',
  },
  { to: '/admin/usage', label: 'Org Usage', icon: Activity, permission: 'usage:read_all' },
  { to: '/admin/audit', label: 'Audit Log', icon: FileSearch, permission: 'audit:read' },
];

function SocketStatusPill() {
  const sockets = useUiStore((s) => s.sockets);
  const entries = Object.entries(sockets);
  if (entries.length === 0) return null;

  const hasError = entries.some(([, st]) => st === 'error');
  const isReconnecting = entries.some(([, st]) => st === 'reconnecting' || st === 'connecting');
  const allConnected = entries.every(([, st]) => st === 'connected');

  const label = hasError
    ? 'Socket error'
    : isReconnecting
      ? 'Reconnecting…'
      : allConnected
        ? 'Live connected'
        : 'Disconnected';

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        hasError && 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400',
        isReconnecting && 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        allConnected &&
          'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        !hasError && !isReconnecting && !allConnected && 'border-border bg-muted text-muted-foreground',
      )}
    >
      {allConnected ? (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      ) : isReconnecting ? (
        <Wifi className="h-3 w-3" />
      ) : (
        <WifiOff className="h-3 w-3" />
      )}
      <span>{label}</span>
    </div>
  );
}

function ToastViewport() {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.variant === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex items-start justify-between gap-2 rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-[0_16px_40px_-16px_rgb(0_0_0/0.5)] animate-[toast-in_0.24s_cubic-bezier(0.22,1,0.36,1)_both]',
            t.variant === 'error' && 'border-destructive/40',
            t.variant === 'warning' && 'border-amber-500/40',
            t.variant === 'success' && 'border-emerald-500/40',
          )}
        >
          <div className="min-w-0 flex-1 space-y-0.5 text-xs">
            <div className="font-semibold text-foreground">{t.title}</div>
            {t.description && <p className="text-muted-foreground break-words">{t.description}</p>}
            {t.requestId && (
              <div className="pt-0.5 text-[11px] text-muted-foreground">
                Request ID: <CopyId id={t.requestId} />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

function NavItemLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors duration-150',
          isActive
            ? 'bg-accent text-foreground shadow-[inset_0_0_0_1px_var(--border)]'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            aria-hidden="true"
            className={cn(
              'absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-r-full bg-primary transition-opacity duration-150',
              isActive ? 'opacity-100' : 'opacity-0',
            )}
          />
          <Icon
            className={cn(
              'h-4 w-4 shrink-0',
              isActive && 'text-primary',
            )}
            aria-hidden="true"
          />
          {!collapsed && (
            <span className="truncate">
              {item.label}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export function AppShell() {
  const { user, can, logout, authMode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const serviceBanner = useUiStore((s) => s.serviceBanner);
  const setServiceBanner = useUiStore((s) => s.setServiceBanner);
  const [profileOpen, setProfileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const visibleMain = MAIN_NAV.filter((item) => !item.permission || can(item.permission));
  const visibleAdmin = ADMIN_NAV.filter((item) => !item.permission || can(item.permission));

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [setTheme, theme]);

  // Ctrl/Cmd+K opens the command palette, except inside the code editor (Monaco uses Ctrl+K chords).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (e.target instanceof Element && e.target.closest('.monaco-editor, .xterm')) return;
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const paletteNav = useMemo(
    () => [
      ...visibleMain.map((n) => ({ to: n.to, label: n.label, icon: n.icon, group: 'Workspace' })),
      ...visibleAdmin.map((n) => ({ to: n.to, label: n.label, icon: n.icon, group: 'Administration' })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleMain.length, visibleAdmin.length],
  );

  // The IDE is a full-height work surface; every other page scrolls and gets an entrance animation.
  const isIde = /^\/projects\/[^/]+/.test(location.pathname);

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Left Sidebar */}
      <aside
        aria-label="Main navigation"
        className={cn(
          'relative z-10 flex shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          sidebarCollapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className="flex h-14 items-center gap-2.5 border-b border-border px-3.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Terminal className="h-4 w-4" />
          </span>
          {!sidebarCollapsed && (
            <span className="truncate font-display text-[15px] font-semibold tracking-tight">Laconic AI</span>
          )}
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto p-2.5">
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <div className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                Workspace
              </div>
            )}
            {visibleMain.map((item) => (
              <NavItemLink key={item.to} item={item} collapsed={sidebarCollapsed} />
            ))}
          </div>

          {visibleAdmin.length > 0 && (
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                  Administration
                </div>
              )}
              {visibleAdmin.map((item) => (
                <NavItemLink key={item.to} item={item} collapsed={sidebarCollapsed} />
              ))}
            </div>
          )}
        </nav>

        {!sidebarCollapsed && (
          <div className="m-2.5 flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
            Jump to anything
            <kbd className="rounded border border-border bg-muted px-1.5 font-mono text-[10px] text-foreground">Ctrl K</kbd>
          </div>
        )}
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <Menu className="h-4 w-4" />
            </Button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              className="hidden h-9 w-72 items-center gap-2 rounded-lg border border-border bg-muted px-3 text-left text-xs text-muted-foreground transition-colors duration-150 hover:border-input hover:text-foreground md:flex cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="flex-1">Search</span>
              <kbd className="rounded border border-border bg-background/50 px-1.5 font-mono text-[10px]">Ctrl K</kbd>
            </button>
            <SocketStatusPill />
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            {user && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-2 pl-1">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-md bg-secondary text-[10px] font-semibold text-foreground"
                      aria-hidden="true"
                    >
                      {initials(user.display_name)}
                    </span>
                    <UserIcon className="sr-only h-3.5 w-3.5" />
                    <span className="max-w-[140px] truncate">{user.display_name}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel>
                    <div className="truncate font-semibold text-foreground">
                      {user.display_name}
                    </div>
                    <div className="truncate text-[11px] font-normal text-muted-foreground">
                      @{user.username} · {user.roles.join(', ')}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setProfileOpen(true)}>
                    <UserIcon className="h-4 w-4" />
                    Profile & Permissions
                  </DropdownMenuItem>
                  {authMode === 'dev' && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => void handleLogout()}
                        className="text-destructive focus:text-destructive"
                      >
                        <LogOut className="h-4 w-4" />
                        Sign out
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>

        {/* Global 503 Service Unavailable Banner */}
        {serviceBanner && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs text-amber-900 animate-fade-in dark:text-amber-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="font-semibold">Service unavailable ({serviceBanner.code}):</span>
              <span>{serviceBanner.message}</span>
              {serviceBanner.requestId && <CopyId id={serviceBanner.requestId} />}
            </div>
            <button
              type="button"
              onClick={() => setServiceBanner(null)}
              aria-label="Dismiss service banner"
              className="rounded p-0.5 hover:bg-amber-500/20 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Route Outlet */}
        <main className="min-h-0 flex-1 overflow-auto">
          <div key={location.pathname} className={cn(isIde ? 'h-full' : 'min-h-full animate-fade-up')}>
            <Outlet />
          </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        navItems={paletteNav}
        theme={theme}
        onToggleTheme={toggleTheme}
        onToggleSidebar={toggleSidebar}
        onSignOut={authMode === 'dev' ? () => void handleLogout() : undefined}
        canCode={can('coding:use')}
      />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <ToastViewport />
    </div>
  );
}
