import { MODELS, tokens, type ModelId } from './rates'

/** Five tokens in for every one token out. That split prices a package. It is not shown on the page. */
const INPUT_SHARE = 5 / 6

/** One credit is one thousand tokens. */
export const TOKENS_PER_CREDIT = 1_000

export type TokenPackage = {
  tokens: number
  credits: number
  price: number
  popular?: boolean
}

export type ModelCredit = {
  id: ModelId
  name: string
  description: string
  packages: TokenPackage[]
}

export function splitTokens(total: number): { input: number; output: number } {
  const input = Math.round(total * INPUT_SHARE)
  const output = total - input
  return { input, output }
}

export function priceTokens(modelId: ModelId, total: number): number {
  const model = MODELS.find((item) => item.id === modelId) ?? MODELS[1]
  const { input, output } = splitTokens(total)
  return (input / 1_000_000) * model.standard.input + (output / 1_000_000) * model.standard.output
}

const SIZES = [1_000_000, 5_000_000, 10_000_000]

export function creditsFor(tokenCount: number): number {
  return tokenCount / TOKENS_PER_CREDIT
}

export function creditsText(tokenCount: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(creditsFor(tokenCount))
}

function packagesFor(modelId: ModelId): TokenPackage[] {
  return SIZES.map((count, index) => ({
    tokens: count,
    credits: creditsFor(count),
    price: priceTokens(modelId, count),
    popular: index === 1,
  }))
}

export const MODEL_CREDITS: ModelCredit[] = MODELS.map((model) => ({
  id: model.id,
  name: model.name,
  description: '1,000 tokens equal 1 credit.',
  packages: packagesFor(model.id),
}))

export function modelCredit(id: string): ModelCredit {
  return MODEL_CREDITS.find((item) => item.id === id) ?? MODEL_CREDITS[1]
}

export function tokenLabel(count: number): string {
  return tokens(count)
}
