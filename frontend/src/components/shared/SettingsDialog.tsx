import { useQuery } from '@tanstack/react-query';
import { Monitor, Search, Settings, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { releasesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { installerVersion, listInstallers } from '@/features/download/installers';
import { cn } from '@/lib/utils';
import { getDesktop } from '@/platform/desktop';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore, type Locale, type ThemeMode } from '@/stores/ui';

type Page = 'general' | 'desktop';

function formatReleasedAt(iso: string, timeZone: string): string {
  const date = new Date(iso);
  try {
    return date.toLocaleString(undefined, { timeZone });
  } catch {
    return date.toLocaleString();
  }
}

function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-3">
      <div className="min-w-0">
        <div className="text-sm text-foreground">{title}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 rounded-full transition-colors',
        checked ? 'bg-primary' : 'bg-muted',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 h-4 w-4 rounded-full bg-background transition-transform',
          checked ? 'left-4' : 'left-0.5',
        )}
      />
    </button>
  );
}

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, locale, setLocale } = useI18n();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const settings = useSettingsStore();
  const desktop = getDesktop();
  const [page, setPage] = useState<Page>('general');
  const [query, setQuery] = useState('');
  const [desktopPrefs, setDesktopPrefs] = useState({ runOnStartup: false, keepInTray: true });
  const release = useQuery({
    queryKey: queryKeys.release,
    queryFn: () => releasesApi.current(),
    enabled: open,
  });
  const installers = useQuery({
    queryKey: ['desktop-installers'],
    queryFn: listInstallers,
    enabled: open && page === 'desktop' && !desktop?.productVersion,
  });
  const version = desktop?.productVersion
    ?? installers.data?.map(installerVersion).filter(Boolean).sort().at(-1)
    ?? release.data?.version;
  const details = version === release.data?.version ? release.data : undefined;

  const pages = useMemo(
    () =>
      [
        { id: 'general' as const, label: t('settings.general'), icon: SlidersHorizontal },
        { id: 'desktop' as const, label: t('settings.desktop'), icon: Monitor },
      ].filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()) || !query.trim()),
    [query, t],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) void desktop?.settings?.get().then(setDesktopPrefs);
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[min(720px,90vh)] max-w-3xl gap-0 overflow-hidden p-0" hideClose={false}>
        <DialogTitle className="sr-only">{t('settings.title')}</DialogTitle>
        <aside className="flex w-52 shrink-0 flex-col border-r border-border bg-muted/40 p-3">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('settings.search')}
              className="h-8 pl-7 text-xs"
            />
          </div>
          <nav className="space-y-0.5">
            {pages.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPage(item.id);
                    if (item.id === 'desktop') void desktop?.settings?.get().then(setDesktopPrefs);
                  }}
                  className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px]',
                    page === item.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>
        <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {page === 'general' && (
            <>
              <h2 className="mb-2 text-base font-medium">{t('settings.general')}</h2>
              <Row title={t('settings.theme')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={theme}
                  onChange={(event) => setTheme(event.target.value as ThemeMode)}
                >
                  <option value="system">{t('settings.system')}</option>
                  <option value="light">{t('settings.light')}</option>
                  <option value="dark">{t('settings.dark')}</option>
                </select>
              </Row>
              <Row title={t('language')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={locale}
                  onChange={(event) => setLocale(event.target.value as Locale)}
                >
                  <option value="en">English</option>
                  <option value="zh-CN">简体中文</option>
                  <option value="zh-TW">繁體中文</option>
                </select>
              </Row>
              <Row title={t('settings.interfaceFont')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.interfaceFont}
                  onChange={(event) => settings.update({ interfaceFont: event.target.value === 'system' ? 'system' : 'default' })}
                >
                  <option value="default">{t('settings.default')}</option>
                  <option value="system">{t('settings.system')}</option>
                </select>
              </Row>
              <Row title={t('settings.transcriptWidth')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.transcriptWidth}
                  onChange={(event) => settings.update({ transcriptWidth: event.target.value === 'wide' ? 'wide' : 'narrow' })}
                >
                  <option value="narrow">{t('settings.narrow')}</option>
                  <option value="wide">{t('settings.wide')}</option>
                </select>
              </Row>
              <Row title={t('settings.zoom')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.zoom}
                  onChange={(event) => settings.update({ zoom: Number(event.target.value) })}
                >
                  {[80, 90, 100, 110, 125, 150].map((value) => (
                    <option key={value} value={value}>
                      {value}%
                    </option>
                  ))}
                </select>
              </Row>
              <Row title={t('settings.motion')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.motion}
                  onChange={(event) => settings.update({ motion: event.target.value === 'reduced' ? 'reduced' : 'system' })}
                >
                  <option value="system">{t('settings.system')}</option>
                  <option value="reduced">{t('settings.reduced')}</option>
                </select>
              </Row>
              <Row title={t('settings.contrast')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.contrast}
                  onChange={(event) => settings.update({ contrast: event.target.value === 'more' ? 'more' : 'system' })}
                >
                  <option value="system">{t('settings.system')}</option>
                  <option value="more">{t('settings.more')}</option>
                </select>
              </Row>
              <Row title={t('settings.scrollToBottom')} hint={t('settings.scrollToBottomHint')}>
                <Toggle
                  label={t('settings.scrollToBottom')}
                  checked={settings.scrollToBottomOnSend}
                  onChange={(scrollToBottomOnSend) => settings.update({ scrollToBottomOnSend })}
                />
              </Row>
              <Row title={t('settings.confirmModel')} hint={t('settings.confirmModelHint')}>
                <Toggle
                  label={t('settings.confirmModel')}
                  checked={settings.confirmModelSwitch}
                  onChange={(confirmModelSwitch) => settings.update({ confirmModelSwitch })}
                />
              </Row>
              <h3 className="mb-1 mt-5 text-sm font-medium">{t('settings.code')}</h3>
              <Row title={t('settings.codeFontSize')}>
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={settings.codeFontSize}
                  onChange={(event) => settings.update({ codeFontSize: Number(event.target.value) })}
                >
                  {[11, 12, 13, 14, 16, 18].map((value) => (
                    <option key={value} value={value}>
                      {value} px
                    </option>
                  ))}
                </select>
              </Row>
            </>
          )}
          {page === 'desktop' && (
            <>
              <h2 className="mb-2 text-base font-medium">{t('settings.desktop')}</h2>
              <Row title={t('settings.version')}>
                <span className="font-mono text-sm">{version ?? '—'}</span>
              </Row>
              <Row title={t('settings.releasedAt')}>
                <span className="text-xs text-muted-foreground">
                  {details ? formatReleasedAt(details.released_at, details.timezone) : '—'}
                </span>
              </Row>
              <Row title={t('settings.timezone')}>
                <span className="text-sm">{details?.timezone ?? '—'}</span>
              </Row>
              <Row title={t('settings.developer')}>
                <span className="text-sm">{details?.developer_name ?? '—'}</span>
              </Row>
              {desktop?.settings && (
                <>
                  <Row title={t('settings.runOnStartup')}>
                    <Toggle
                      label={t('settings.runOnStartup')}
                      checked={desktopPrefs.runOnStartup}
                      onChange={(runOnStartup) => {
                        void desktop.settings?.set({ runOnStartup }).then(setDesktopPrefs);
                      }}
                    />
                  </Row>
                  <Row title={t('settings.keepInTray')} hint={t('settings.keepInTrayHint')}>
                    <Toggle
                      label={t('settings.keepInTray')}
                      checked={desktopPrefs.keepInTray}
                      onChange={(keepInTray) => {
                        void desktop.settings?.set({ keepInTray }).then(setDesktopPrefs);
                      }}
                    />
                  </Row>
                  <Row title={t('settings.checkUpdates')}>
                    <button
                      type="button"
                      className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
                      onClick={() => void desktop.settings?.checkUpdates()}
                    >
                      {t('settings.checkUpdates')}
                    </button>
                  </Row>
                </>
              )}
              {!desktop && (
                <p className="mt-4 text-xs text-muted-foreground">{t('settings.desktopOnly')}</p>
              )}
            </>
          )}
          <div className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <Settings className="h-3.5 w-3.5" />
            {t('settings.title')}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
