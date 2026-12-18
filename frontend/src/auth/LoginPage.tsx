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
  UserPlus,
  Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { authApi } from '@/api/endpoints';
import { CopyId } from '@/components/shared/CopyId';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AmbientBackground } from '@/components/immersive/AmbientBackground';
import { cn } from '@/lib/utils';
import { prefersReducedMotion } from '@/lib/motion';
import { useUiStore } from '@/stores/ui';
import { LanguageMenu } from '@/components/shared/LanguageMenu';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from './AuthProvider';
import { SsoOtpRequired } from './sso';

const DEV_PRESET_USERS: { username: string; role: MessageKey }[] = [
  { username: 'alice', role: 'login.roleDeveloper' },
  { username: 'admin', role: 'login.roleAdmin' },
  { username: 'audrey', role: 'login.roleAuditor' },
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
      className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-[color-mix(in_srgb,var(--card)_85%,transparent)] font-mono text-[12.5px] leading-relaxed shadow-[0_40px_100px_-40px_rgb(0_0_0/0.8)] backdrop-blur-xl"
    >
      <div className="flex items-center gap-1.5 border-b border-border px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
        <span className="ml-3 text-[11px] text-muted-foreground">claude · session</span>
        <span className="ml-auto flex items-center gap-1.5 text-[10px] text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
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
                  <span className="font-semibold text-primary">❯ </span>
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
              {typing && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-foreground/80 animate-blink" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const FEATURES: { icon: typeof Bot; label: MessageKey }[] = [
  { icon: Bot, label: 'login.feature.agent' },
  { icon: ShieldCheck, label: 'login.feature.approvals' },
  { icon: GitBranch, label: 'login.feature.git' },
  { icon: Zap, label: 'login.feature.streams' },
];

const OTP_LENGTH = 6;

function VerificationCodeInput({
  value,
  onChange,
  onComplete,
  disabled,
  label,
  digitLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  onComplete: (code: string) => void;
  disabled?: boolean;
  label: string;
  digitLabel: (index: number) => string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, index) => value[index] ?? '');

  function write(next: string, focusIndex: number) {
    const clean = next.replace(/\D/g, '').slice(0, OTP_LENGTH);
    onChange(clean);
    refs.current[Math.min(focusIndex, OTP_LENGTH - 1)]?.focus();
    if (clean.length === OTP_LENGTH) onComplete(clean);
  }

  return (
    <div className="flex justify-between gap-2" role="group" aria-label={label}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            refs.current[index] = element;
          }}
          value={digit}
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={index === 0 ? OTP_LENGTH : 1}
          disabled={disabled}
          aria-label={digitLabel(index + 1)}
          className="h-12 w-11 rounded-md border border-input bg-background text-center text-lg font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onChange={(event) => {
            const raw = event.target.value.replace(/\D/g, '');
            if (!raw) {
              const chars = digits.slice();
              chars[index] = '';
              write(chars.join(''), index);
              return;
            }
            if (raw.length > 1) {
              write(raw, raw.length - 1);
              return;
            }
            const chars = digits.slice();
            chars[index] = raw;
            write(chars.join(''), index + 1);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && !digits[index] && index > 0) {
              const chars = digits.slice();
              chars[index - 1] = '';
              write(chars.join(''), index - 1);
              event.preventDefault();
            }
          }}
          onPaste={(event) => {
            event.preventDefault();
            const text = event.clipboardData.getData('text').replace(/\D/g, '');
            write(text, text.length - 1);
          }}
        />
      ))}
    </div>
  );
}

export function LoginPage() {
  const { t } = useI18n();
  const { authMode, isAuthenticated, login, register, confirmOtp } = useAuth();
  const addToast = useUiStore((s) => s.addToast);
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regEmployeeId, setRegEmployeeId] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [otpEmail, setOtpEmail] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const triedOtp = useRef('');
  const verifyingOtp = useRef(false);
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
        <Card className="w-full max-w-md animate-scale-in">
          <CardHeader>
            <div className="mb-2 flex items-center gap-2 text-amber-500">
              <ShieldAlert className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-wide">
                {t('login.ssoRequired')}
              </span>
            </div>
            <CardTitle>{t('login.notSignedIn')}</CardTitle>
            <CardDescription>{t('login.trustedBody')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" />
              {t('login.reload')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError({ message: t('login.missingCredentials') });
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const me = await login(trimmed, password);
      const defaultRoute = me.permissions.includes('coding:use')
        ? '/'
        : me.permissions.includes('admin:dashboard')
          ? '/admin'
          : '/usage';
      navigate(from === '/' ? defaultRoute : from, { replace: true });
    } catch (err) {
      if (err instanceof SsoOtpRequired) {
        setOtpEmail(err.email);
        setError(null);
        return;
      }
      if (isApiError(err)) {
        setError({ message: err.message, code: err.code, requestId: err.requestId });
      } else {
        setError({ message: err instanceof Error ? err.message : t('login.signInFailed') });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const verifyCode = async (code: string) => {
    if (!otpEmail || code.length !== OTP_LENGTH || verifyingOtp.current || triedOtp.current === code) return;
    verifyingOtp.current = true;
    triedOtp.current = code;
    setSubmitting(true);
    setError(null);
    try {
      const me = await confirmOtp(otpEmail, code);
      const defaultRoute = me.permissions.includes('coding:use')
        ? '/'
        : me.permissions.includes('admin:dashboard')
          ? '/admin'
          : '/usage';
      navigate(from === '/' ? defaultRoute : from, { replace: true });
    } catch (err) {
      const cancelled = err instanceof Error && /cancel/i.test(`${err.name} ${err.message}`);
      if (cancelled) return;
      triedOtp.current = '';
      setOtp('');
      if (isApiError(err)) {
        setError({ message: err.message, code: err.code, requestId: err.requestId });
      } else {
        setError({ message: err instanceof Error ? err.message : t('login.verifyFailed') });
      }
    } finally {
      verifyingOtp.current = false;
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanDisplayName = regDisplayName.trim();
    const cleanUsername = regUsername.trim().toLowerCase();
    const cleanEmail = regEmail.trim();
    const cleanEmpId = regEmployeeId.trim();

    if (!cleanDisplayName || !cleanUsername || !cleanEmail || !regPassword) {
      setError({ message: t('login.fillRequired') });
      return;
    }
    if (regPassword.length < 8) {
      setError({ message: t('login.passwordLength') });
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError({ message: t('login.passwordMismatch') });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await register({
        display_name: cleanDisplayName,
        username: cleanUsername,
        email: cleanEmail,
        employee_id: cleanEmpId || null,
        password: regPassword,
      });
      addToast({
        title: t('login.accountCreated'),
        description: t('login.accountCreatedBody'),
        variant: 'success',
      });
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof SsoOtpRequired) {
        setOtpEmail(err.email);
        setError(null);
        return;
      }
      if (isApiError(err)) {
        setError({ message: err.message, code: err.code, requestId: err.requestId });
      } else {
        setError({ message: err instanceof Error ? err.message : t('login.registerFailed') });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpEmail) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await authApi.ssoResendOtp(otpEmail);
      addToast({ title: t('login.codeSent'), description: result.message, variant: 'success' });
    } catch (err) {
      if (isApiError(err)) {
        setError({ message: err.message, code: err.code, requestId: err.requestId });
      } else {
        setError({ message: err instanceof Error ? err.message : t('login.codeFailed') });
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
        <div className="space-y-6">
          <p className="text-sm font-medium text-muted-foreground">{t('login.product')}</p>
          <h2 className="max-w-2xl text-balance font-display text-5xl font-semibold leading-[1.05] tracking-tight xl:text-6xl">
            {t('login.heroLead')} <span className="text-primary">{t('login.heroAccent')}</span> {t('login.heroTail')}
          </h2>
          <p className="max-w-lg text-lg text-muted-foreground">{t('login.heroBody')}</p>
          <div className="flex flex-wrap gap-2">
            {FEATURES.map(({ icon: Icon, label }) => (
              <span
                key={label}
                className="inline-flex items-center gap-2 rounded-full border border-border bg-[color-mix(in_srgb,var(--background)_60%,transparent)] px-3 py-1.5 text-xs text-foreground/90"
              >
                <Icon className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                {t(label)}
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
            <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Terminal className="h-5 w-5" />
            </span>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              {t('login.product')}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{t('login.subtitle')}</p>
          </div>
          <div className="flex justify-end">
            <LanguageMenu showLabel />
          </div>

          <Card className="rounded-2xl">
            <CardHeader className="space-y-3">
              <div role="tablist" aria-label={t('login.mode')} className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setOtpEmail(null);
                    setOtp('');
                    setError(null);
                  }}
                  className={cn(
                    'rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    mode === 'login'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('login.signIn')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setOtpEmail(null);
                    setOtp('');
                    setError(null);
                  }}
                  className={cn(
                    'rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    mode === 'register'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('login.register')}
                </button>
              </div>
              <div className="flex items-center justify-between">
                <CardTitle>
                  {otpEmail ? t('login.verification') : mode === 'login' ? t('login.signIn') : t('login.createAccount')}
                </CardTitle>
                {import.meta.env.DEV && <Badge variant="warning">{t('login.devMode')}</Badge>}
              </div>
              <CardDescription>
                {otpEmail
                  ? t('login.otpHint', { email: otpEmail })
                  : mode === 'login'
                    ? authMode === 'sso'
                      ? t('login.ssoHint')
                      : t('login.passwordHint')
                    : t('login.registerHint')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {otpEmail ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void verifyCode(otp);
                  }}
                  className="space-y-4"
                >
                  <VerificationCodeInput
                    value={otp}
                    onChange={setOtp}
                    onComplete={(code) => void verifyCode(code)}
                    disabled={submitting}
                    label={t('login.verificationAria')}
                    digitLabel={(index) => t('login.digit', { n: index })}
                  />
                  {error && (
                    <div
                      role="alert"
                      className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
                    >
                      <p className="font-medium">{error.message}</p>
                    </div>
                  )}
                  {submitting && (
                    <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {t('login.checking')}
                    </p>
                  )}
                  <button
                    type="button"
                    className="w-full text-xs text-muted-foreground underline-offset-2 hover:underline cursor-pointer"
                    disabled={submitting}
                    onClick={() => void handleResendOtp()}
                  >
                    {t('login.resend')}
                  </button>
                </form>
              ) : mode === 'login' ? (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="login-username" className="text-sm font-medium text-foreground">
                      {t('login.username')}
                    </label>
                    <Input
                      id="login-username"
                      name="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t('login.usernamePlaceholder')}
                      autoComplete="username"
                      disabled={submitting}
                      className="h-10"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="login-password" className="text-sm font-medium text-foreground">
                      {t('login.password')}
                    </label>
                    <Input
                      id="login-password"
                      name="password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      maxLength={128}
                      disabled={submitting}
                      className="h-10"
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

                  <Button type="submit" size="lg" className="group h-10 w-full" disabled={submitting}>
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {t('login.signingIn')}
                      </>
                    ) : (
                      <>
                        {t('login.signIn')}
                        <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleRegisterSubmit} className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="reg-display-name" className="text-xs font-medium text-foreground">
                      {t('login.fullName')}
                    </label>
                    <Input
                      id="reg-display-name"
                      value={regDisplayName}
                      onChange={(e) => setRegDisplayName(e.target.value)}
                      placeholder={t('login.namePlaceholder')}
                      autoComplete="name"
                      disabled={submitting}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="reg-username" className="text-xs font-medium text-foreground">
                        {t('login.username')}
                      </label>
                      <Input
                        id="reg-username"
                        value={regUsername}
                        onChange={(e) => setRegUsername(e.target.value)}
                        placeholder={t('login.usernameExample')}
                        autoComplete="username"
                        disabled={submitting}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="reg-emp-id" className="text-xs font-medium text-foreground">
                        {t('login.employeeId')} <span className="text-muted-foreground">{t('login.optional')}</span>
                      </label>
                      <Input
                        id="reg-emp-id"
                        value={regEmployeeId}
                        onChange={(e) => setRegEmployeeId(e.target.value)}
                        placeholder={t('login.empPlaceholder')}
                        disabled={submitting}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="reg-email" className="text-xs font-medium text-foreground">
                      {t('login.email')}
                    </label>
                    <Input
                      id="reg-email"
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="jane@laconic.co.th"
                      autoComplete="email"
                      disabled={submitting}
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="reg-password" className="text-xs font-medium text-foreground">
                        {t('login.password')}
                      </label>
                      <Input
                        id="reg-password"
                        type="password"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={8}
                        maxLength={128}
                        disabled={submitting}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="reg-confirm-password" className="text-xs font-medium text-foreground">
                        {t('login.confirmPassword')}
                      </label>
                      <Input
                        id="reg-confirm-password"
                        type="password"
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={8}
                        maxLength={128}
                        disabled={submitting}
                        required
                      />
                    </div>
                  </div>

                  <p className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
                    {t('login.pendingNote')}
                  </p>

                  {error && (
                    <div
                      role="alert"
                      className="animate-[toast-in_0.4s_ease_both] rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <p className="font-medium">{error.message}</p>
                      </div>
                    </div>
                  )}

                  <Button type="submit" size="lg" className="h-10 w-full" disabled={submitting}>
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {t('login.creating')}
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                        {t('login.register')}
                      </>
                    )}
                  </Button>
                </form>
              )}

              {mode === 'login' && import.meta.env.DEV && (
                <div className="mt-6 border-t border-border pt-4">
                  <p className="mb-2.5 text-xs font-medium text-muted-foreground">{t('login.quickFill')}</p>
                  <div className="grid grid-cols-3 gap-2">
                    {DEV_PRESET_USERS.map((preset) => (
                      <button
                        key={preset.username}
                        type="button"
                        onClick={() => setUsername(preset.username)}
                        aria-pressed={username === preset.username}
                        className={cn(
                          'spotlight flex flex-col items-center gap-1.5 rounded-xl border border-border bg-muted px-2 py-2.5 text-xs transition-colors duration-150 hover:border-input cursor-pointer',
                          username === preset.username && 'border-primary bg-accent',
                        )}
                      >
                        <span
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-[11px] font-semibold uppercase text-foreground',
                          )}
                          aria-hidden="true"
                        >
                          {preset.username.slice(0, 2)}
                        </span>
                        <span className="font-medium text-foreground">{preset.username}</span>
                        <span className="text-[10px] text-muted-foreground">({t(preset.role)})</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
