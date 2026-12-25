import { apiFetch } from '../client';

export type PricingPage = {
  eyebrow: string;
  brand: string;
  headline: string;
  intro: string;
  note: string;
  footer_left: string;
  footer_right: string;
  currency: string;
};

export type PricingPlan = {
  id: string;
  level: string;
  name: string;
  detail: string;
  price: string;
  badge: string;
  featured: boolean;
  includes_label: string;
  features: string[];
  button_label: string;
};

export type PricingPlans = {
  kicker: string;
  title: string;
  description: string;
  duration_days: number;
  selected_plan_id: string | null;
  plans: PricingPlan[];
};

export type PricingEnterprise = {
  kicker: string;
  title: string;
  description: string;
  name: string;
  detail: string;
  features: string[];
  price_label: string;
  price_placeholder: string;
  note_label: string;
  note_placeholder: string;
  button_label: string;
};

export type PricingCredit = {
  kicker: string;
  title: string;
  description: string;
  card_title: string;
  card_description: string;
  amount_label: string;
  amount_placeholder: string;
  button_label: string;
  min_amount: string;
  max_amount: string;
  summary_label: string;
  pay_label: string;
  quotation_label: string;
  disclaimer: string;
};

export type PricingContent = {
  page: PricingPage;
  plans: PricingPlans;
  enterprise: PricingEnterprise;
  credit: PricingCredit;
};

export type PricingSection = keyof PricingContent;

export const pricingApi = {
  get() {
    return apiFetch<PricingContent>('/pricing');
  },
  update<S extends PricingSection>(section: S, content: PricingContent[S]) {
    return apiFetch<PricingContent>(`/admin/pricing/${section}`, { method: 'PUT', body: content });
  },
};
