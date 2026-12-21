import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectNative } from '@/components/ui/select-native';
import { Textarea } from '@/components/ui/textarea';
import { getDesktop, type ConnectorMatch, type McpServerInput } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';
import { parsePairs } from './mcpForm';

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** MCP servers for "On this computer" sessions; shown only in the desktop app that supports them. */
export function McpServersSection() {
  const mcp = getDesktop()?.localAgent?.mcp;
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const [type, setType] = useState<'stdio' | 'http'>('stdio');
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [secrets, setSecrets] = useState('');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<ConnectorMatch[]>([]);

  const list = useQuery({ queryKey: ['mcp-servers'], queryFn: () => mcp!.list(), enabled: Boolean(mcp) });

  const add = useMutation({
    mutationFn: async () => {
      const pairs = parsePairs(secrets, type === 'stdio' ? '=' : ':');
      if (!pairs) throw new Error(type === 'stdio' ? 'Write each variable as NAME=value.' : 'Write each header as Name: value.');
      const server: McpServerInput =
        type === 'stdio'
          ? { name, type, command, args: lines(args), env: pairs }
          : { name, type, url, headers: pairs };
      const res = await mcp!.add(server);
      if (!res.ok) throw new Error(res.error);
    },
    onSuccess: () => {
      setName('');
      setCommand('');
      setArgs('');
      setUrl('');
      setSecrets('');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
      addToast({ title: 'MCP server added', description: 'It is used from your next message.', variant: 'success' });
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : 'Unexpected error';
      if (message !== 'Cancelled.') addToast({ title: 'Could not add server', description: message, variant: 'error' });
    },
  });

  const remove = useMutation({
    mutationFn: (serverName: string) => mcp!.remove(serverName),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] }),
  });

  const search = useMutation({
    mutationFn: async () => {
      if (!mcp?.search) return [];
      return mcp.search(query);
    },
    onSuccess: (rows) => setMatches(rows),
    onError: () => addToast({ title: 'Could not search connectors', variant: 'error' }),
  });

  const connect = useMutation({
    mutationFn: async (id: string) => {
      if (!mcp?.connect) throw new Error('This desktop build cannot connect a catalog service.');
      const res = await mcp.connect(id);
      if (!res.ok) throw new Error(res.error);
      return res;
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
      addToast({
        title: `${res.title || 'Connector'} saved`,
        description: 'Ask in the chat to sign in, then I can use it.',
        variant: 'success',
      });
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : 'Unexpected error';
      addToast({ title: 'Could not connect', description: message, variant: 'error' });
    },
  });

  if (!mcp) return null;
  const servers = list.data ?? [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };

  return (
    <div className="space-y-2.5 border-t border-border pt-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Plug className="h-4 w-4 text-primary" />
          MCP servers
        </div>
        <span className="text-[11px] text-muted-foreground">{servers.length} added</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Connections for &ldquo;On this computer&rdquo; sessions. Search Claude&rsquo;s connectors, or add a server yourself.
        Each connection stays on this computer, and you are asked before each tool it runs.
      </p>

      {mcp.search && mcp.connect && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim().length >= 2) search.mutate();
          }}
        >
          <div className="flex gap-2">
            <Input
              aria-label="Search connectors"
              placeholder="Search connectors, e.g. Google Sheets"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button type="submit" size="xs" variant="outline" disabled={search.isPending || query.trim().length < 2}>
              Search
            </Button>
          </div>
          {matches.length > 0 && (
            <div className="divide-y divide-border rounded-md border border-border">
              {matches.map((match) => (
                <div key={match.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{match.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{match.oneLiner || match.url}</div>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    disabled={connect.isPending}
                    onClick={() => connect.mutate(match.id)}
                  >
                    Connect
                  </Button>
                </div>
              ))}
            </div>
          )}
        </form>
      )}

      {servers.length > 0 && (
        <div className="divide-y divide-border rounded-md border border-border">
          {servers.map((s) => (
            <div key={s.name} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium">{s.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {s.type === 'http' ? 'https' : 'command'}
                  </Badge>
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {s.type === 'http' ? s.url : [s.command, ...(s.args ?? [])].join(' ')}
                </div>
                {[...s.envKeys, ...s.headerKeys].length > 0 && (
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    Saved values: {[...s.envKeys, ...s.headerKeys].join(', ')}
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                aria-label={`Remove ${s.name}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(s.name)}
              >
                <Trash2 className="h-3 w-3" />
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}

      {!open ? (
        <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
          Add server
        </Button>
      ) : (
        <form onSubmit={submit} className="space-y-2 rounded-md border border-border p-3">
          <div className="grid grid-cols-2 gap-2">
            <Input aria-label="Server name" placeholder="Name, e.g. tiktok" value={name} onChange={(e) => setName(e.target.value)} />
            <SelectNative aria-label="Server type" value={type} onChange={(e) => setType(e.target.value as 'stdio' | 'http')}>
              <option value="stdio">Local command</option>
              <option value="http">HTTPS address</option>
            </SelectNative>
          </div>
          {type === 'stdio' ? (
            <>
              <Input aria-label="Command" placeholder="Command, e.g. cmd" value={command} onChange={(e) => setCommand(e.target.value)} />
              <Textarea
                aria-label="Arguments"
                rows={3}
                placeholder={'One argument per line, e.g.\n/c\nnpx\n-y\nsome-mcp-server'}
                value={args}
                onChange={(e) => setArgs(e.target.value)}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                On Windows, run npx through <code>cmd</code> with <code>/c</code> as the first argument.
              </p>
            </>
          ) : (
            <Input aria-label="Address" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          )}
          <Textarea
            aria-label={type === 'stdio' ? 'Environment variables' : 'Headers'}
            rows={2}
            placeholder={type === 'stdio' ? 'Environment variables, one NAME=value per line (optional)' : 'Headers, one Name: value per line (optional)'}
            value={secrets}
            onChange={(e) => setSecrets(e.target.value)}
            className="font-mono text-xs"
          />
          <p className="text-[11px] text-muted-foreground">Values are saved encrypted and can&rsquo;t be viewed again.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={add.isPending || !name.trim()}>
              Add server
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
