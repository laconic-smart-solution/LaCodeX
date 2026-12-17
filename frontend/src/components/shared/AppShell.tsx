import {
  Activity,
  AlertTriangle,
  BarChart3,
  FileSearch,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { CommandPalette } from '@/components/immersive/CommandPalette';
import { cn } from '@/lib/utils';
import { useDesktopLinks } from '@/platform/useDesktopLinks';
import { useUiStore } from '@/stores/ui';
import { CopyId } from './CopyId';
import { ProfileDialog } from './ProfileDialog';
import { type NavItem, Sidebar } from './Sidebar';

const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Workspace', icon: LayoutDashboard, end: true, permission: 'coding:use' },
  { to: '/projects', label: 'Projects', icon: FolderKanban, end: true, permission: 'coding:use' },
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

export function AppShell() {
  useDesktopLinks();
  const { can, logout, authMode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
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
  const isIde = /^\/(projects|local)\/[^/]+/.test(location.pathname);

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <Sidebar
        mainNav={visibleMain}
        adminNav={visibleAdmin}
        onOpenSearch={() => setPaletteOpen(true)}
        onOpenProfile={() => setProfileOpen(true)}
        onToggleTheme={toggleTheme}
        onSignOut={authMode === 'trusted_header' ? undefined : () => void handleLogout()}
      />

      {/* Main Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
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
        onSignOut={authMode === 'trusted_header' ? undefined : () => void handleLogout()}
        canCode={can('coding:use')}
      />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <ToastViewport />
    </div>
  );
}
