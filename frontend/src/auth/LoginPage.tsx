import { AlertCircle, RefreshCw, ShieldAlert, Terminal } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { CopyId } from '@/components/shared/CopyId';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from './AuthProvider';

const DEV_PRESET_USERS = [
  { username: 'alice', role: 'Developer' },
  { username: 'admin', role: 'Super Admin' },
  { username: 'audrey', role: 'Auditor' },
];

export function LoginPage() {
  const { authMode, isAuthenticated, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string | null } | null>(
    null,
  );

  const from = (location.state as { from?: string } | null)?.from || '/';

  if (isAuthenticated) {
    return <Navigate to={from} replace />;
  }

  if (authMode === 'trusted_header') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-2 flex items-center gap-2 text-amber-500">
              <ShieldAlert className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-wide">
                SSO Authentication Required
              </span>
            </div>
            <CardTitle>Not signed in</CardTitle>
            <CardDescription>
              Identity is managed by the corporate reverse proxy (trusted-header mode). Your
              session was not authenticated by Apache.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" />
              Reload page
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setError({ message: 'Please enter a username.' });
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const me = await login(trimmed);
      const defaultRoute = me.permissions.includes('coding:use')
        ? '/'
        : me.permissions.includes('admin:dashboard')
          ? '/admin'
          : '/usage';
      navigate(from === '/' ? defaultRoute : from, { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        setError({ message: err.message, code: err.code, requestId: err.requestId });
      } else {
        setError({ message: err instanceof Error ? err.message : 'Sign-in failed' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30">
            <Terminal className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Laconic AI Workspace
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Internal AI coding platform powered by Claude Code
          </p>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Sign in</CardTitle>
              <Badge variant="warning">Dev Mode</Badge>
            </div>
            <CardDescription>
              Enter an active developer or administrator username to obtain a development token.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-username" className="text-sm font-medium text-foreground">
                  Username
                </label>
                <Input
                  id="login-username"
                  name="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. alice"
                  autoComplete="username"
                  disabled={submitting}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-1">
                      <p className="font-medium">{error.message}</p>
                      {(error.code || error.requestId) && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] opacity-90">
                          {error.code && <span className="font-mono">{error.code}</span>}
                          {error.requestId && (
                            <span className="inline-flex items-center gap-1">
                              Req: <CopyId id={error.requestId} />
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>

            <div className="mt-5 border-t border-border pt-4">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Quick fill dev users</p>
              <div className="flex flex-wrap gap-2">
                {DEV_PRESET_USERS.map((preset) => (
                  <Button
                    key={preset.username}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setUsername(preset.username)}
                  >
                    {preset.username}
                    <span className="text-muted-foreground">({preset.role})</span>
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
