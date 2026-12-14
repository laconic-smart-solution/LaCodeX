import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { isApiError } from '@/api/client';
import { usersApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { copyToClipboard } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

function errorText(err: unknown): string {
  return isApiError(err) ? err.message : 'Unexpected error';
}

export function LcnKeySection({
  open,
  prefix,
  onIssued,
}: {
  open: boolean;
  prefix: string | null | undefined;
  onIssued: () => Promise<void>;
}) {
  const addToast = useUiStore((s) => s.addToast);
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setIssuedKey(null);
      setCopied(false);
    }
  }, [open]);

  const generate = useMutation({
    mutationFn: () => usersApi.generateMyLcnKey(),
    onSuccess: async (data) => {
      setIssuedKey(data.api_key);
      setCopied(false);
      await onIssued();
    },
    onError: (err) =>
      addToast({
        title: 'Could not generate the LCN key',
        description: errorText(err),
        variant: 'error',
      }),
  });

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">LCN API key</div>
        <span className="font-mono text-xs text-muted-foreground">
          {prefix ? `${prefix}…` : 'Not generated'}
        </span>
      </div>
      {issuedKey ? (
        <div className="space-y-2">
          <label htmlFor="my-lcn-key" className="text-xs text-muted-foreground">
            Copy this key now. It will not be shown again.
          </label>
          <Input id="my-lcn-key" readOnly value={issuedKey} className="font-mono text-xs" />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void copyToClipboard(issuedKey).then((ok) => setCopied(ok));
            }}
          >
            {copied ? 'Copied' : 'Copy key'}
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" disabled={generate.isPending} onClick={() => generate.mutate()}>
          {generate.isPending ? 'Generating…' : prefix ? 'Regenerate LCN key' : 'Generate LCN key'}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Use this key to call Laconic. Regenerating it stops the previous key.
      </p>
    </div>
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
