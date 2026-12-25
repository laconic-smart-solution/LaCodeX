export type QuoteMode = 'plan' | 'enterprise' | 'credit'

export type QuoteState = {
  mode: QuoteMode
  plan: string
  planPrice: number
  planDays: number
  enterprisePrice: number
  enterpriseLine: string
  creditLabel: string
  creditPrice: number
  currency: string
}

export type QuoteSummary = {
  title: string
  planText: string
  duration: string
  extra: string
  total: number
  totalText: string
}

export function money(amount: number, currency = 'USD'): string {
  const digits = amount > 0 && amount < 0.01 ? 4 : currency === 'MMK' ? 0 : 2
  const symbol = currency === 'USD' ? '$' : currency === 'CNY' ? '¥' : currency === 'THB' ? '฿' : currency === 'SGD' ? 'S$' : currency === 'MMK' ? 'K' : ''
  return `${symbol}${Number(amount).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`
}

export function quotationSummary(state: QuoteState): QuoteSummary {
  let total = 0
  let title = ''
  let planText = ''
  let duration = '—'
  const extra = state.mode === 'credit' ? state.creditLabel : 'No credits selected'

  if (state.mode === 'enterprise') {
    total = state.enterprisePrice
    title = 'Enterprise quotation'
    planText = 'Enterprise'
    duration = 'Custom'
  } else if (state.mode === 'credit') {
    total = state.creditPrice
    title = 'Credit-only purchase'
    planText = 'No subscription'
    duration = 'Not included'
  } else {
    total = state.planPrice
    title = `${state.plan} workspace`
    planText = state.plan
    duration = `${state.planDays} days`
  }

  return { title, planText, duration, extra, total, totalText: money(total, state.currency) }
}
