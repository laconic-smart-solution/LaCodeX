import {
  AlertCircle,
  ArrowRight,
  Bot,
  GitBranch,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { CopyId } from '@/components/shared/CopyId';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AmbientBackground } from '@/components/immersive/AmbientBackground';
import { cn } from '@/lib/utils';
import { prefersReducedMotion } from '@/lib/motion';
import { useAuth } from './AuthProvider';

const DEV_PRESET_USERS = [
  { username: 'alice', role: 'Developer', hue: 'from-violet-500 to-cyan-400' },
  { username: 'admin', role: 'Super Admin', hue: 'from-fuchsia-500 to-violet-500' },
  { username: 'audrey', role: 'Auditor', hue: 'from-emerald-400 to-cyan-500' },
];

const DEMO_LINES: { kind: 'prompt' | 'tool' | 'ok' | 'say'; text: string }[] = [
  { kind: 'prompt', text: 'Add rate limiting to the /login endpoint' },
  { kind: 'tool', text: 'Read  app/api/auth.py' },
  { kind: 'tool', text: 'Edit  app/api/auth.py  (+18 −2)' },
  { kind: 'tool', text: 'Bash  pytest tests/test_auth.py' },
  { kind: 'ok', text: '12 passed in 0.84s' },
  { kind: 'say', text: 'Done. Logins are now limited to 5 per minute per IP.' },
];

/** Types the demo session line by line, then loops. Shows everything at once for reduced motion. */
function TerminalDemo() {
  const reduced = prefersReducedMotion();
  const [line, setLine] = useState(reduced ? DEMO_LINES.length : 0);
  const [chars, setChars] = useState(0);

  useEffect(() => {
    if (reduced) return;
    if (line >= DEMO_LINES.length) {
      const t = setTimeout(() => {
        setLine(0);
        setChars(0);
      }, 4200);
      return () => clearTimeout(t);
    }
    const current = DEMO_LINES[line].text;
    if (chars < current.length) {
      const speed = DEMO_LINES[line].kind === 'prompt' ? 38 : 12;
      const t = setTimeout(() => setChars((c) => c + 1), speed);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      setLine((l) => l + 1);
      setChars(0);
    }, DEMO_LINES[line].kind === 'prompt' ? 650 : 380);
    return () => clearTimeout(t);
  }, [line, chars, reduced]);

  return (
    <div
      aria-hidden="true"
      className="glass relative w-full max-w-xl overflow-hidden rounded-2xl border border-border font-mono text-[12.5px] leading-relaxed animate-float"
    >
      <div className="flex items-center gap-1.5 border-b border-border px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
        <span className="ml-3 text-[11px] text-muted-foreground">claude · session</span>
        <span className="ml-auto flex items-center gap-1.5 text-[10px] text-emerald-400">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153)]" />
          live
        </span>
      </div>
      <div className="min-h-[214px] space-y-1.5 px-4 py-3.5">
        {DEMO_LINES.slice(0, Math.min(line + 1, DEMO_LINES.length)).map((l, i) => {
          const text = i < line ? l.text : l.text.slice(0, chars);
          const typing = i === line;
          return (
            <div key={i} className="animate-fade-in">
              {l.kind === 'prompt' && (
                <span>
                  <span className="text-aurora font-bold">❯ </span>
                  <span className="text-foreground">{text}</span>
                </span>
              )}
              {l.kind === 'tool' && (
                <span className="text-cyan-300/90">
                  <span className="text-violet-300">⏺ </span>
                  {text}
                </span>
              )}
              {l.kind === 'ok' && <span className="text-emerald-300">  ✓ {text}</span>}
              {l.kind === 'say' && <span className="text-foreground/90">{text}</span>}
              {typing && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-cyan-300 animate-blink" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: Bot, label: 'Claude Code agent' },
  { icon: ShieldCheck, label: 'Approvals for risky actions' },
  { icon: GitBranch, label: 'Git & GitHub built in' },
  { icon: Zap, label: 'Live streaming' },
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
      <div className="relative flex min-h-screen items-center justify-center p-4">
        <AmbientBackground />
        <Card className="border-beam w-full max-w-md animate-scale-in">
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
    <div className="relative flex min-h-screen overflow-hidden">
      <AmbientBackground />

      {/* Hero */}
      <section className="relative hidden flex-1 flex-col justify-center gap-10 px-12 py-16 lg:flex xl:px-20">
        <div className="stagger space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-muted-foreground backdrop-blur-md">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-aurora-3 shadow-[0_0_8px_var(--aurora-3)]" />
            Internal AI coding platform
          </div>
          <h2 className="font-display text-6xl font-bold leading-[1.02] tracking-tight xl:text-7xl">
            Code at the
            <br />
            <span className="text-aurora">speed of thought.</span>
          </h2>
          <p className="max-w-lg text-lg text-muted-foreground">
            Your own workspace, an editor, a terminal and Claude Code working beside you. Every
            risky action waits for your approval.
          </p>
          <div className="flex flex-wrap gap-2">
            {FEATURES.map(({ icon: Icon, label }) => (
              <span
                key={label}
                className="spotlight inline-flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1.5 text-xs text-foreground/90 backdrop-blur-md transition-transform duration-300 hover:-translate-y-0.5"
              >
                <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                {label}
              </span>
            ))}
          </div>
        </div>
        <TerminalDemo />
      </section>

      {/* Sign-in */}
      <section className="relative flex w-full items-center justify-center p-6 lg:w-[480px] lg:shrink-0 lg:border-l lg:border-border lg:bg-[color-mix(in_srgb,var(--background)_40%,transparent)] lg:backdrop-blur-xl">
        <div className="w-full max-w-sm space-y-7 animate-scale-in">
          <div className="flex flex-col items-center text-center">
            <div className="relative mb-4 flex h-14 w-14 items-center justify-center">
              <span className="absolute inset-0 rounded-2xl bg-aurora opacity-70 blur-xl animate-pulse" aria-hidden="true" />
              <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-aurora text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.45)]">
                <Terminal className="h-7 w-7" />
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Laconic AI Workspace
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Internal AI coding platform powered by Claude Code
            </p>
          </div>

          <Card className="border-beam rounded-2xl">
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
                    className="h-11"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="animate-[toast-in_0.4s_ease_both] rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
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

                <Button type="submit" size="lg" className="group h-11 w-full text-[15px]" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Signing in…
                    </>
                  ) : (
                    <>
                      Sign in
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                    </>
                  )}
                </Button>
              </form>

              <div className="mt-6 border-t border-border pt-4">
                <p className="mb-2.5 text-xs font-medium text-muted-foreground">Quick fill dev users</p>
                <div className="grid grid-cols-3 gap-2">
                  {DEV_PRESET_USERS.map((preset) => (
                    <button
                      key={preset.username}
                      type="button"
                      onClick={() => setUsername(preset.username)}
                      aria-pressed={username === preset.username}
                      className={cn(
                        'spotlight group flex flex-col items-center gap-1.5 rounded-xl border border-border bg-muted px-2 py-2.5 text-xs transition-all duration-200 hover:-translate-y-0.5 cursor-pointer',
                        username === preset.username &&
                          'border-[color-mix(in_srgb,var(--aurora-1)_60%,transparent)] shadow-[0_0_24px_-8px_var(--aurora-1)]',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-bold uppercase text-white transition-transform duration-300 group-hover:scale-110',
                          preset.hue,
                        )}
                        aria-hidden="true"
                      >
                        {preset.username.slice(0, 2)}
                      </span>
                      <span className="font-semibold text-foreground">{preset.username}</span>
                      <span className="text-[10px] text-muted-foreground">({preset.role})</span>
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
