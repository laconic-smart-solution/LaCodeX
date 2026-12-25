export const CURRENCIES = ['USD', 'CNY', 'THB', 'SGD', 'MMK'] as const

export type CurrencyCode = (typeof CURRENCIES)[number]

const SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  CNY: '¥',
  THB: '฿',
  SGD: 'S$',
  MMK: 'K',
}

export function normalizeCurrency(value: string | null | undefined): CurrencyCode {
  const code = (value ?? 'USD').trim().toUpperCase()
  return (CURRENCIES as readonly string[]).includes(code) ? (code as CurrencyCode) : 'USD'
}

export function currencySymbol(value: string | null | undefined): string {
  return SYMBOLS[normalizeCurrency(value)]
}
