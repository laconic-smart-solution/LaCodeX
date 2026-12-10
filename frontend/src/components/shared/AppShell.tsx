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
  Shield,
  Sun,
  Terminal,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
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
      {allConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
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
            'pointer-events-auto flex items-start justify-between gap-2 rounded-lg border bg-card p-3.5 text-card-foreground shadow-lg',
            t.variant === 'error' && 'border-destructive/50 bg-destructive/10',
            t.variant === 'warning' && 'border-amber-500/50 bg-amber-500/10',
            t.variant === 'success' && 'border-emerald-500/50 bg-emerald-500/10',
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

export function AppShell() {
  const { user, can, logout, authMode } = useAuth();
  const navigate = useNavigate();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const serviceBanner = useUiStore((s) => s.serviceBanner);
  const setServiceBanner = useUiStore((s) => s.setServiceBanner);
  const [profileOpen, setProfileOpen] = useState(false);

  const visibleMain = MAIN_NAV.filter((item) => !item.permission || can(item.permission));
  const visibleAdmin = ADMIN_NAV.filter((item) => !item.permission || can(item.permission));

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* Left Sidebar */}
      <aside
        aria-label="Main navigation"
        className={cn(
          'flex shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-all duration-150',
          sidebarCollapsed ? 'w-14' : 'w-56',
        )}
      >
        <div className="flex h-13 items-center gap-2 border-b border-border px-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Terminal className="h-4 w-4" />
          </div>
          {!sidebarCollapsed && (
            <span className="truncate text-sm font-bold tracking-tight">Laconic AI</span>
          )}
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto p-2">
          <div className="space-y-0.5">
            {!sidebarCollapsed && (
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Workspace
              </div>
            )}
            {visibleMain.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive
                        ? 'bg-primary/15 text-primary'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </NavLink>
              );
            })}
          </div>

          {visibleAdmin.length > 0 && (
            <div className="space-y-0.5">
              {!sidebarCollapsed && (
                <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Administration
                </div>
              )}
              {visibleAdmin.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isActive
                          ? 'bg-primary/15 text-primary'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                );
              })}
            </div>
          )}
        </nav>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <Menu className="h-4 w-4" />
            </Button>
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
                  <Button variant="outline" size="sm" className="gap-2">
                    <UserIcon className="h-3.5 w-3.5" />
                    <span className="max-w-[140px] truncate">{user.display_name}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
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
            className="flex items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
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
          <Outlet />
        </main>
      </div>

      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <ToastViewport />
    </div>
  );
}
