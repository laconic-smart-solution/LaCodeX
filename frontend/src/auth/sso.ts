const authServerUrl = (
  import.meta.env.VITE_AUTH_SERVER_URL || 'https://api-auths.laconic.co.th/v1'
).replace(/\/$/, '');

const applicationCode = import.meta.env.VITE_APPLICATION_CODE || 'lacodex';

export class SsoOtpRequired extends Error {
  readonly email: string;

  constructor(email: string) {
    super('Enter the verification code sent to your email.');
    this.email = email;
  }
}

interface SsoToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface SsoLoginData {
  userId: string;
  email: string;
  otpVerified: boolean;
  token: SsoToken | null;
}

export interface SsoSession {
  accessToken: string;
  expiresAt: number;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string };
    if (body.message) return body.message;
  } catch {
    // The authorize server sometimes returns an empty body.
  }
  return 'Sign-in failed. Please try again.';
}

function sessionFrom(data: SsoLoginData): SsoSession {
  if (!data.token?.access_token) {
    throw new Error('The authorize server did not return an access token.');
  }
  const expiresIn = data.token.expires_in && data.token.expires_in > 0 ? data.token.expires_in : 3600;
  return {
    accessToken: data.token.access_token,
    expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
  };
}

export async function signInToAuthorizeServer(identifier: string, password: string): Promise<SsoSession> {
  const response = await fetch(`${authServerUrl}/lcn-sso/auth/login`, {
    method: 'POST',
    headers: {
      Accept: '*/*',
      'Content-Type': 'application/json',
      'X-Application-Code': applicationCode,
    },
    body: JSON.stringify({ username: identifier.trim(), password }),
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as { data?: SsoLoginData };
  const data = body.data;
  if (!data) throw new Error('Sign-in failed. Please try again.');
  if (!data.otpVerified) {
    throw new SsoOtpRequired(data.email);
  }
  return sessionFrom(data);
}

export async function verifyAuthorizeServerOtp(email: string, otp: string): Promise<SsoSession> {
  const params = new URLSearchParams({
    email,
    otp: otp.trim(),
    applicationCode,
  });
  const response = await fetch(`${authServerUrl}/lcn-sso/auth/verify/otp?${params.toString()}`, {
    method: 'POST',
    headers: { Accept: '*/*' },
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as { data?: SsoLoginData };
  if (!body.data) throw new Error('Verification failed. Please try again.');
  return sessionFrom(body.data);
}
