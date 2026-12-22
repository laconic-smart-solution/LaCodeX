import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { pluginsApi } from '@/api/endpoints';
import type { PluginKind, PluginOut } from '@/api/endpoints/plugins';
import { queryKeys } from '@/api/queryKeys';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { getDesktop, type McpServerSummary } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';

const TABS: { id: PluginKind; label: 'plugins.all' | 'plugins.connectors' | 'plugins.skills' | 'plugins.addons' }[] = [
  { id: 'all', label: 'plugins.all' },
  { id: 'connectors', label: 'plugins.connectors' },
  { id: 'skills', label: 'plugins.skills' },
  { id: 'addons', label: 'plugins.addons' },
];

function kindLabel(kind: string, t: ReturnType<typeof useI18n>['t']): string {
  if (kind === 'skill') return t('plugins.skill');
  if (kind === 'addon') return t('plugins.addon');
  return t('plugins.connector');
}

function PluginIcon({ iconUrl }: { iconUrl: string | null }) {
  return <PluginIconImage key={iconUrl ?? 'none'} iconUrl={iconUrl} />;
}

function PluginIconImage({ iconUrl }: { iconUrl: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!iconUrl) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void pluginsApi
      .icon(iconUrl)
      .then((next) => {
        if (cancelled) {
          URL.revokeObjectURL(next);
          return;
        }
        objectUrl = next;
        setSrc(next);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [iconUrl]);

  if (!iconUrl || failed || !src) {
    return (
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-muted-foreground">
        <Plug className="h-4 w-4" aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      className="h-9 w-9 shrink-0 rounded-lg bg-accent object-cover"
      onError={() => setFailed(true)}
    />
  );
}

function PluginCard({
  plugin,
  added,
  onAdd,
  busy,
}: {
  plugin: PluginOut;
  added: boolean;
  onAdd: (plugin: PluginOut) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  return (
    <article className="flex items-start gap-3 rounded-xl border border-border bg-card p-3.5">
      <PluginIcon iconUrl={plugin.icon_url} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-medium text-foreground">{plugin.name}</h3>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {plugin.summary || plugin.publisher || t('plugins.connector')}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={added ? 'secondary' : 'outline'}
            disabled={busy || added}
            onClick={() => onAdd(plugin)}
          >
            {added ? t('plugins.added') : t('plugins.add')}
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {plugin.kinds.map((kind) => kindLabel(kind, t)).join(' · ')}
          {plugin.publisher ? ` · ${plugin.publisher}` : ''}
          {plugin.sign_in_required ? ` · ${t('plugins.signIn')}` : ''}
        </p>
      </div>
    </article>
  );
}

export function PluginsPage() {
  const { t } = useI18n();
  const addToast = useUiStore((s) => s.addToast);
  const queryClient = useQueryClient();
  const mcp = getDesktop()?.localAgent?.mcp;
  const [kind, setKind] = useState<PluginKind>('all');
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<PluginOut[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draft.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    setPages([]);
    setNextPage(null);
  }, [kind, query]);

  const catalog = useQuery({
    queryKey: queryKeys.plugins({ q: query, kind }),
    queryFn: () => pluginsApi.list({ q: query || undefined, kind, limit: 24 }),
  });

  useEffect(() => {
    if (!catalog.data) return;
    setPages((current) => (current.length ? current : catalog.data.items));
    setNextPage((current) => current ?? catalog.data.next_page);
  }, [catalog.data]);

  const installed = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => mcp!.list(),
    enabled: Boolean(mcp),
  });

  const addedUrls = useMemo(() => {
    const urls = new Set<string>();
    for (const server of installed.data ?? []) {
      if (server.url) urls.add(server.url);
    }
    return urls;
  }, [installed.data]);

  const iconByUrl = useMemo(() => {
    const icons: Record<string, string> = {};
    for (const plugin of [...(catalog.data?.items ?? []), ...pages]) {
      if (plugin.connector_url && plugin.icon_url) icons[plugin.connector_url] = plugin.icon_url;
    }
    return icons;
  }, [catalog.data, pages]);

  const addedNames = useMemo(() => new Set((installed.data ?? []).map((server) => server.name)), [installed.data]);

  const add = useMutation({
    mutationFn: async (plugin: PluginOut) => {
      if (!plugin.installable || !plugin.connector_url) {
        throw new Error(t('plugins.notInstallable'));
      }
      if (!mcp) throw new Error(t('plugins.desktopOnly'));
      const result = await mcp.add({ name: plugin.server_name, type: 'http', url: plugin.connector_url });
      if (!result.ok) throw new Error(result.error);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
      addToast({ title: t('plugins.added'), variant: 'success' });
    },
    onError: (error) => {
      addToast({
        title: t('plugins.addFailed'),
        description: error instanceof Error ? error.message : t('plugins.addFailed'),
        variant: 'error',
      });
    },
  });

  const remove = useMutation({
    mutationFn: async (server: McpServerSummary) => {
      if (!mcp) throw new Error(t('plugins.desktopOnly'));
      await mcp.remove(server.name);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
    },
  });

  const showPopular = kind === 'all' && !query;
  const popular = showPopular ? pages.slice(0, 10) : [];
  const catalogItems = showPopular ? pages.slice(10) : pages;

  async function loadMore() {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await pluginsApi.list({ q: query || undefined, kind, limit: 24, page: nextPage });
      setPages((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextPage(page.next_page);
    } catch (error) {
      addToast({
        title: t('plugins.unavailable'),
        description: error instanceof Error ? error.message : t('plugins.unavailable'),
        variant: 'error',
      });
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('plugins.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('plugins.subtitle')}</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('plugins.search')}
            aria-label={t('plugins.search')}
            className="pl-9"
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t('plugins.title')}>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={kind === tab.id}
              onClick={() => setKind(tab.id)}
              className={cn(
                'rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                kind === tab.id ? 'bg-foreground text-background' : 'bg-accent text-muted-foreground hover:text-foreground',
              )}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
      </div>

      {mcp && (installed.data?.length ?? 0) > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{t('plugins.your')}</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {(installed.data ?? []).map((server) => (
              <div key={server.name} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <PluginIcon iconUrl={server.url ? (iconByUrl[server.url] ?? null) : null} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{server.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{server.url || server.command}</div>
                  </div>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => remove.mutate(server)}>
                  {t('plugins.remove')}
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}

      {catalog.isPending && <LoadingState label={t('plugins.loading')} />}
      {catalog.error && (
        <ErrorState error={catalog.error} title={t('plugins.unavailable')} onRetry={() => void catalog.refetch()} />
      )}

      {catalog.data && pages.length === 0 && (
        <EmptyState icon={<Plug className="h-5 w-5" />} title={t('plugins.empty')} description={t('plugins.emptyHint')} />
      )}

      {popular.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{t('plugins.popular')}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {popular.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                added={Boolean(plugin.connector_url && addedUrls.has(plugin.connector_url)) || addedNames.has(plugin.server_name)}
                busy={add.isPending}
                onAdd={(item) => add.mutate(item)}
              />
            ))}
          </div>
        </section>
      )}

      {catalogItems.length > 0 && (
        <section className="space-y-3">
          {showPopular && <h2 className="text-sm font-medium">{t('plugins.more')}</h2>}
          <div className="grid gap-3 md:grid-cols-2">
            {catalogItems.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                added={Boolean(plugin.connector_url && addedUrls.has(plugin.connector_url)) || addedNames.has(plugin.server_name)}
                busy={add.isPending}
                onAdd={(item) => add.mutate(item)}
              />
            ))}
          </div>
        </section>
      )}

      {nextPage && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
            {t('plugins.showMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
