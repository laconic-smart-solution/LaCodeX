import {
  Activity,
  AlertTriangle,
  BarChart3,
  FileSearch,
  FolderKanban,
  HardDrive,
  LayoutDashboard,
  Puzzle,
  Shield,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { CommandPalette } from '@/components/immersive/CommandPalette';
import { cn } from '@/lib/utils';
import { getDesktop } from '@/platform/desktop';
import { useDesktopLinks } from '@/platform/useDesktopLinks';
import { useLocalSessionEvents } from '@/features/local/useLocalSessionEvents';
import { PluginsDesktopDialog } from '@/features/plugins/PluginsDesktopDialog';
import { TopUpDialog } from '@/features/usage/TopUpDialog';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { CopyId } from './CopyId';
import { ProfileDialog } from './ProfileDialog';
import { SettingsDialog } from './SettingsDialog';
import { type NavItem, Sidebar } from './Sidebar';

function ToastViewport() {
  const { t } = useI18n();
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label={t('shell.notifications')}
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.variant === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex items-start justify-between gap-2 rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-[0_16px_40px_-16px_rgb(0_0_0/0.5)] animate-[toast-in_0.24s_cubic-bezier(0.22,1,0.36,1)_both]',
            toast.variant === 'error' && 'border-destructive/40',
            toast.variant === 'warning' && 'border-amber-500/40',
            toast.variant === 'success' && 'border-emerald-500/40',
          )}
        >
          <div className="min-w-0 flex-1 space-y-0.5 text-xs">
            <div className="font-semibold text-foreground">{toast.title}</div>
            {toast.description && <p className="text-muted-foreground break-words">{toast.description}</p>}
            {toast.requestId && (
              <div className="pt-0.5 text-[11px] text-muted-foreground">
                {t('shell.requestId')} <CopyId id={toast.requestId} />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label={t('shell.dismiss')}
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
  useLocalSessionEvents();
  const { t, locale } = useI18n();
  const { can, logout, authMode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const serviceBanner = useUiStore((s) => s.serviceBanner);
  const setServiceBanner = useUiStore((s) => s.setServiceBanner);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pluginsGateOpen, setPluginsGateOpen] = useState(false);

  useEffect(() => {
    if (!getDesktop() && location.pathname === '/plugins') setPluginsGateOpen(true);
  }, [location.pathname]);

  const visibleMain = (
    [
      { to: '/workspace', label: t('nav.workspace'), icon: LayoutDashboard, end: true, permission: 'coding:use' },
      { to: '/projects', label: t('nav.projects'), icon: FolderKanban, end: true, permission: 'coding:use' },
      { to: '/plugins', label: t('nav.plugins'), icon: Puzzle, end: true },
      { to: '/usage', label: t('nav.usage'), icon: BarChart3 },
    ] as NavItem[]
  ).filter((item) => !item.permission || can(item.permission));
  const sidebarMain = visibleMain.filter((item) => item.to !== '/workspace');
  const visibleAdmin = (
    [
      { to: '/admin', label: t('nav.overview'), icon: Shield, end: true, permission: 'admin:dashboard' },
      { to: '/admin/users', label: t('nav.users'), icon: Users, permission: 'users:read' },
      { to: '/admin/workspaces', label: t('nav.workspaces'), icon: HardDrive, permission: 'workspaces:read_all' },
      { to: '/admin/usage', label: t('nav.orgUsage'), icon: Activity, permission: 'usage:read_all' },
      { to: '/admin/plans', label: t('nav.plans'), icon: Tag, permission: 'users:write' },
      { to: '/admin/audit', label: t('nav.audit'), icon: FileSearch, permission: 'audit:read' },
    ] as NavItem[]
  ).filter((item) => !item.permission || can(item.permission));

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [setTheme, theme]);

  // Claude-like tokens apply only while the signed-in shell is mounted, so login stays unchanged.
  useEffect(() => {
    document.documentElement.classList.add('claude-app');
    return () => document.documentElement.classList.remove('claude-app');
  }, []);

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
      ...visibleMain.map((n) => ({ to: n.to, label: n.label, icon: n.icon, group: t('shell.groupWorkspace') })),
      ...visibleAdmin.map((n) => ({ to: n.to, label: n.label, icon: n.icon, group: t('shell.groupAdmin') })),
    ],
    [locale, t, visibleMain, visibleAdmin],
  );

  // The IDE is a full-height work surface; every other page scrolls and gets an entrance animation.
  const isIde =
    /^\/(local)?$/.test(location.pathname) || /^\/(projects|local)\/[^/]+/.test(location.pathname);

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <Sidebar
        mainNav={sidebarMain}
        adminNav={visibleAdmin}
        onOpenSearch={() => setPaletteOpen(true)}
        onOpenProfile={() => setProfileOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleTheme={toggleTheme}
        onSignOut={authMode === 'trusted_header' ? undefined : () => void handleLogout()}
        onPluginsBlocked={() => setPluginsGateOpen(true)}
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
              <span className="font-semibold">{t('shell.serviceUnavailable', { code: serviceBanner.code })}</span>
              <span>{serviceBanner.message}</span>
              {serviceBanner.requestId && <CopyId id={serviceBanner.requestId} />}
            </div>
            <button
              type="button"
              onClick={() => setServiceBanner(null)}
              aria-label={t('shell.dismissBanner')}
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
        onPluginsBlocked={() => setPluginsGateOpen(true)}
      />
      <PluginsDesktopDialog open={pluginsGateOpen} onOpenChange={setPluginsGateOpen} />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <TopUpDialog />
      <ToastViewport />
    </div>
  );
}
