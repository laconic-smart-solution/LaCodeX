/** Anthropic list prices, USD per million tokens.
 * Source: https://platform.claude.com/docs/en/about-claude/pricing
 * Read 17 December 2026.
 */

export type ModelId = 'haiku-5-5' | 'sonnet-5-5' | 'opus-5-5'

export type TokenRates = {
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
}

export type ModelRate = {
  id: ModelId
  name: string
  note: string
  standard: TokenRates
  /** Haiku prompts over 100,000 tokens. */
  longContext?: TokenRates
}

export const MODELS: ModelRate[] = [
  {
    id: 'haiku-5-5',
    name: 'Claude Haiku 5.5',
    note: 'Short tasks such as sorting, extraction, and routing.',
    standard: {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite5m: 0.125,
      cacheWrite1h: 0.2,
    },
    longContext: {
      input: 0.5,
      output: 2.5,
      cacheRead: 0.05,
      cacheWrite5m: 0.625,
      cacheWrite1h: 1,
    },
  },
  {
    id: 'sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    note: 'The model Laconic uses for most coding sessions.',
    standard: {
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite5m: 2.5,
      cacheWrite1h: 4,
    },
  },
  {
    id: 'opus-5-5',
    name: 'Claude Opus 5.5',
    note: 'Longer coding and research sessions.',
    standard: {
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite5m: 5,
      cacheWrite1h: 8,
    },
  },
]

export type Usage = {
  modelId: ModelId
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWrite5mTokens: number
  cacheWrite1hTokens: number
  longContext: boolean
  batch: boolean
}

export type QuoteLine = {
  label: string
  tokens: number
  ratePerMillion: number
  amount: number
}

export type Quote = {
  model: ModelRate
  rates: TokenRates
  rows: QuoteLine[]
  listTotal: number
  total: number
  batch: boolean
}

function line(label: string, tokens: number, ratePerMillion: number, batch: boolean): QuoteLine {
  const list = (tokens / 1_000_000) * ratePerMillion
  return {
    label,
    tokens,
    ratePerMillion: batch ? ratePerMillion / 2 : ratePerMillion,
    amount: batch ? list / 2 : list,
  }
}

export function buildQuote(usage: Usage): Quote {
  const model = MODELS.find((item) => item.id === usage.modelId) ?? MODELS[1]
  const rates = usage.longContext && model.longContext ? model.longContext : model.standard
  const rows = [
    line('Input', usage.inputTokens, rates.input, usage.batch),
    line('Output', usage.outputTokens, rates.output, usage.batch),
    line('Cache read', usage.cacheReadTokens, rates.cacheRead, usage.batch),
    line('Cache write, 5 minutes', usage.cacheWrite5mTokens, rates.cacheWrite5m, usage.batch),
    line('Cache write, 1 hour', usage.cacheWrite1hTokens, rates.cacheWrite1h, usage.batch),
  ].filter((row) => row.tokens > 0)
  const total = rows.reduce((sum, row) => sum + row.amount, 0)
  return {
    model,
    rates,
    rows,
    listTotal: usage.batch ? total * 2 : total,
    total,
    batch: usage.batch,
  }
}

export function money(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: amount > 0 && amount < 0.01 ? 4 : 2,
  }).format(amount)
}

export function tokens(count: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(count)
}

export function rateLabel(rate: number): string {
  return `${money(rate)} / million`
}
