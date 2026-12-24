import type { PricingContent } from './plans'

const API = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
const TOKEN_KEY = 'laconic_pricing_token'

export type Account = {
  display_name: string
  username: string
}

export type Session =
  | { otp_required: true; email: string }
  | { otp_required: false; access_token: string }

export type Checkout = {
  reference: string
  redirect_url: string
  amount: string
  currency: string
  label: string
  status: string
}

export function savedToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY)
}

export function saveToken(value: string) {
  sessionStorage.setItem(TOKEN_KEY, value)
}

export function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY)
}

async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body) headers.set('Content-Type', 'application/json')
  const current = savedToken()
  if (current) headers.set('Authorization', `Bearer ${current}`)
  const response = await fetch(`${API}/api/v1${path}`, { ...init, headers })
  const body = (await response.json().catch(() => ({}))) as {
    error?: { message?: string }
    message?: string
  }
  if (!response.ok) {
    throw new Error(body.error?.message || body.message || 'The request failed.')
  }
  return body as T
}

export function pricingContent() {
  return send<PricingContent>('/pricing')
}

export function signIn(username: string, password: string) {
  return send<Session>('/auth/sso/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function verifyCode(email: string, otp: string) {
  return send<Session>('/auth/sso/verify-otp', {
    method: 'POST',
    body: JSON.stringify({ email, otp }),
  })
}

export function currentUser() {
  return send<Account>('/users/me')
}

export function startCheckout(body: {
  kind: 'plan' | 'credit'
  plan_id?: string
  amount?: number
  return_url: string
}) {
  return send<Checkout>('/billing/checkout', { method: 'POST', body: JSON.stringify(body) })
}

export function checkoutStatus(reference: string) {
  return send<Checkout>(`/billing/checkout/${encodeURIComponent(reference)}`)
}
