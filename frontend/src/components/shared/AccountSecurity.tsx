import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { isApiError } from '@/api/client';
import { usersApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiStore } from '@/stores/ui';

function errorText(err: unknown): string {
  return isApiError(err) ? err.message : 'Unexpected error';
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
