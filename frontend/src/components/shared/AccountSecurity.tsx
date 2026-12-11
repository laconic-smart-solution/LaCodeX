import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { isApiError } from '@/api/client';
import { usersApi } from '@/api/endpoints';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiStore } from '@/stores/ui';

const KEY_QUERY = ['me', 'anthropic-key'] as const;

function errorText(err: unknown): string {
  return isApiError(err) ? err.message : 'Unexpected error';
}

/** The signed-in user's own Claude API key. Write-only: the server returns the last 4 characters. */
export function ClaudeKeySection() {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const [apiKey, setApiKey] = useState('');

  const status = useQuery({ queryKey: KEY_QUERY, queryFn: () => usersApi.claudeKey() });
  const configured = status.data?.configured ?? false;

  const save = useMutation({
    mutationFn: () => usersApi.saveClaudeKey(apiKey.trim()),
    // Drop the typed key from memory as soon as the server has it.
    onSuccess: (data) => {
      setApiKey('');
      queryClient.setQueryData(KEY_QUERY, data);
      addToast({ title: 'Claude API key saved', variant: 'success' });
    },
    onError: (err) =>
      addToast({ title: 'Could not save the key', description: errorText(err), variant: 'error' }),
  });

  const remove = useMutation({
    mutationFn: () => usersApi.removeClaudeKey(),
    onSuccess: (data) => {
      queryClient.setQueryData(KEY_QUERY, data);
      addToast({ title: 'Claude API key removed', variant: 'success' });
    },
    onError: (err) =>
      addToast({ title: 'Could not remove the key', description: errorText(err), variant: 'error' }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (apiKey.trim()) save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="claude-api-key" className="text-sm font-medium">
          Claude API key
        </label>
        {status.data && (
          <Badge variant={configured ? 'success' : 'warning'}>
            {configured ? `Set, ends in ${status.data.hint}` : 'Not set'}
          </Badge>
        )}
      </div>
      <div className="flex gap-2">
        <Input
          id="claude-api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={configured ? 'Paste a new key to replace it' : 'sk-ant-…'}
        />
        <Button type="submit" disabled={!apiKey.trim() || save.isPending}>
          Save key
        </Button>
        {configured && (
          <Button variant="outline" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Remove
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Your sessions use this key. It is stored encrypted and is never shown again.
      </p>
    </form>
  );
}

export function PasswordSection() {
  const addToast = useUiStore((s) => s.addToast);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const mismatch = repeat !== '' && next !== repeat;

  const change = useMutation({
    mutationFn: () => usersApi.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setRepeat('');
      addToast({ title: 'Password changed', variant: 'success' });
    },
    onError: (err) =>
      addToast({
        title: 'Could not change password',
        description: errorText(err),
        variant: 'error',
      }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!mismatch) change.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="text-sm font-medium">Change password</div>
      <Input
        type="password"
        aria-label="Current password"
        placeholder="Current password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        required
      />
      <Input
        type="password"
        aria-label="New password"
        placeholder="New password (8 characters or more)"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        value={next}
        onChange={(e) => setNext(e.target.value)}
        required
      />
      <Input
        type="password"
        aria-label="Repeat new password"
        placeholder="Repeat new password"
        autoComplete="new-password"
        value={repeat}
        onChange={(e) => setRepeat(e.target.value)}
        aria-invalid={mismatch}
        required
      />
      {mismatch && <p className="text-xs text-destructive">The two new passwords differ.</p>}
      <Button type="submit" variant="outline" disabled={change.isPending || mismatch}>
        {change.isPending ? 'Changing…' : 'Change password'}
      </Button>
    </form>
  );
}
