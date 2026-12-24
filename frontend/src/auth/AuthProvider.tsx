import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  type ApiError,
  getExplanatoryErrorMessage,
  isApiError,
  SERVICE_UNAVAILABLE_CODES,
  setApiHandlers,
  TOAST_EXPLANATORY_CODES,
} from '@/api/client';
import { authApi, usersApi } from '@/api/endpoints';
import type { SsoSessionOut } from '@/api/endpoints/auth';
import { queryKeys } from '@/api/queryKeys';
import type { MeOut, PermissionCode, RegisterRequest } from '@/api/types';
import { useUiStore } from '@/stores/ui';
import { SsoOtpRequired } from './sso';
import {
  type AuthMode,
  clearAccessToken,
  getAuthMode,
  hasSession,
  setAccessToken,
  usesBearerToken,
} from './tokenStorage';
import { ensureFreshAccessToken } from './refresh';

export interface AuthContextValue {
  user: MeOut | null;
  authMode: AuthMode;
  isLoading: boolean;
  isAuthenticated: boolean;
  trustedHeaderUnauthenticated: boolean;
  authError: ApiError | null;
  login: (username: string, password: string) => Promise<MeOut>;
  confirmOtp: (email: string, otp: string) => Promise<MeOut>;
  register: (body: RegisterRequest) => Promise<MeOut>;
  logout: () => Promise<void>;
  can: (permission: PermissionCode | string) => boolean;
  canAny: (permissions: Array<PermissionCode | string>) => boolean;
  refetchUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const authMode = getAuthMode();
  const [hasToken, setHasToken] = useState<boolean>(() =>
    usesBearerToken() ? hasSession() : true,
  );
  const [trustedHeaderUnauthenticated, setTrustedHeaderUnauthenticated] = useState(false);

  const handleUnauthorized = useCallback(() => {
    if (usesBearerToken()) {
      clearAccessToken();
      setHasToken(false);
      queryClient.removeQueries({ queryKey: queryKeys.me });
    } else {
      setTrustedHeaderUnauthenticated(true);
    }
  }, [authMode, queryClient]);

  useEffect(() => {
    setApiHandlers({
      onUnauthorized: handleUnauthorized,
      onGlobalError: (err) => {
        const ui = useUiStore.getState();
        if (err.code === 'CREDIT_EXHAUSTED') ui.setTopUpOpen(true);
        if (TOAST_EXPLANATORY_CODES.has(err.code)) {
          ui.addToast({
            title: err.code.replace(/_/g, ' '),
            description: getExplanatoryErrorMessage(err),
            requestId: err.requestId,
            variant: 'warning',
          });
        }
        if (
          (err.status === 503 || SERVICE_UNAVAILABLE_CODES.has(err.code)) &&
          err.code !== 'GITHUB_NOT_CONFIGURED'
        ) {
          ui.setServiceBanner({
            code: err.code,
            message: err.message,
            requestId: err.requestId,
          });
        }
      },
    });
    return () => {
      setApiHandlers({ onUnauthorized: null, onGlobalError: null });
    };
  }, [handleUnauthorized]);

  const meQuery = useQuery({
    queryKey: queryKeys.me,
    queryFn: () => usersApi.me(),
    enabled: usesBearerToken() ? hasToken : !trustedHeaderUnauthenticated,
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!usesBearerToken() || !hasToken) return;
    const renew = () => {
      void ensureFreshAccessToken();
    };
    renew();
    const timer = window.setInterval(renew, 30_000);
    return () => window.clearInterval(timer);
  }, [hasToken]);

  const adoptToken = useCallback(
    async (accessToken: string, expiresAt: number, refreshToken?: string | null): Promise<MeOut> => {
      setAccessToken(accessToken, expiresAt, refreshToken ?? null);
      setHasToken(true);
      setTrustedHeaderUnauthenticated(false);
      const me = await usersApi.me();
      queryClient.setQueryData(queryKeys.me, me);
      return me;
    },
    [queryClient],
  );

  const adoptSsoSession = useCallback(
    async (session: SsoSessionOut, fallbackEmail: string): Promise<MeOut> => {
      if (session.otp_required || !session.access_token || session.expires_at == null) {
        throw new SsoOtpRequired(session.email || fallbackEmail);
      }
      return adoptToken(session.access_token, session.expires_at, session.refresh_token);
    },
    [adoptToken],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<MeOut> => {
      if (getAuthMode() === 'sso') {
        const session = await authApi.ssoLogin({ username: username.trim(), password });
        return adoptSsoSession(session, username.trim());
      }
      const tokenOut = await authApi.devToken({ username: username.trim(), password });
      return adoptToken(tokenOut.access_token, tokenOut.expires_at);
    },
    [adoptSsoSession, adoptToken],
  );

  const confirmOtp = useCallback(
    async (email: string, otp: string): Promise<MeOut> => {
      const session = await authApi.ssoVerifyOtp({ email, otp: otp.trim() });
      return adoptSsoSession(session, email);
    },
    [adoptSsoSession],
  );

  const register = useCallback(
    async (body: RegisterRequest): Promise<MeOut> => {
      if (getAuthMode() === 'sso') {
        const session = await authApi.ssoRegister(body);
        return adoptSsoSession(session, body.email);
      }
      const tokenOut = await authApi.register(body);
      setAccessToken(tokenOut.access_token, tokenOut.expires_at);
      setHasToken(true);
      setTrustedHeaderUnauthenticated(false);
      const me = await queryClient.fetchQuery({
        queryKey: queryKeys.me,
        queryFn: () => usersApi.me(),
      });
      return me;
    },
    [adoptSsoSession, queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore errors during logout
    }
    clearAccessToken();
    setHasToken(false);
    queryClient.clear();
  }, [queryClient]);

  const user = meQuery.data ?? null;

  const permissionSet = useMemo(() => new Set(user?.permissions ?? []), [user?.permissions]);

  const can = useCallback(
    (permission: PermissionCode | string) => permissionSet.has(permission),
    [permissionSet],
  );

  const canAny = useCallback(
    (permissions: Array<PermissionCode | string>) =>
      permissions.some((perm) => permissionSet.has(perm)),
    [permissionSet],
  );

  const refetchUser = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.me });
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authMode,
      isLoading:
        (usesBearerToken() ? hasToken : !trustedHeaderUnauthenticated) &&
        meQuery.isPending,
      isAuthenticated: Boolean(user),
      trustedHeaderUnauthenticated,
      authError: isApiError(meQuery.error) ? meQuery.error : null,
      login,
      confirmOtp,
      register,
      logout,
      can,
      canAny,
      refetchUser,
    }),
    [
      user,
      authMode,
      trustedHeaderUnauthenticated,
      hasToken,
      meQuery.isPending,
      meQuery.error,
      login,
      confirmOtp,
      register,
      logout,
      can,
      canAny,
      refetchUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
