/** Pricing page content, as served by GET /api/v1/pricing. Admins edit it on the Plans page. */

export type Plan = {
  id: string
  level: string
  name: string
  detail: string
  /** Decimal text, for example "40" or "39.50". */
  price: string
  badge: string
  featured: boolean
  includes_label: string
  features: string[]
  button_label: string
}

export type PricingContent = {
  page: {
    eyebrow: string
    brand: string
    headline: string
    intro: string
    note: string
    footer_left: string
    footer_right: string
    currency?: string
  }
  plans: {
    kicker: string
    title: string
    description: string
    duration_days: number
    selected_plan_id: string | null
    plans: Plan[]
  }
  enterprise: {
    kicker: string
    title: string
    description: string
    name: string
    detail: string
    features: string[]
    price_label: string
    price_placeholder: string
    note_label: string
    note_placeholder: string
    button_label: string
  }
  credit: {
    kicker: string
    title: string
    description: string
    card_title: string
    card_description: string
    amount_label: string
    amount_placeholder: string
    button_label: string
    min_amount: string
    max_amount: string
    summary_label: string
    pay_label: string
    quotation_label: string
    disclaimer: string
  }
}

/** Whole dollars stay short ("40"); cents are shown in full ("39.50"). */
export function usd(amount: string | number): string {
  const value = Number(amount)
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value)
}
