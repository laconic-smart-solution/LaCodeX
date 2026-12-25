export const CURRENCIES = [
  { code: 'USD', label: 'USD (US Dollar)' },
  { code: 'CNY', label: 'CNY (Chinese Yuan)' },
  { code: 'THB', label: 'THB (Thai Baht)' },
  { code: 'SGD', label: 'SGD (Singapore Dollar)' },
  { code: 'MMK', label: 'MMK (Myanmar Kyat)' },
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number]['code'];

export function normalizeCurrency(value: string | null | undefined): CurrencyCode {
  const code = (value ?? 'USD').trim().toUpperCase();
  return CURRENCIES.some((item) => item.code === code) ? (code as CurrencyCode) : 'USD';
}

export function replaceCurrencyCode(text: string, from: string, to: string): string {
  if (!from || from === to) return text;
  return text.split(from).join(to);
}
