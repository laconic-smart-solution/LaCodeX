export type PlanTone = 'paper' | 'ink'

export type Plan = {
  id: string
  level: string
  name: string
  detail: string
  price: number
  mark?: string
  tone: PlanTone
  includesLabel: string
  features: string[]
}

/** Quotation amounts for 30 days. Change these figures here. */
export const PLANS: Plan[] = [
  {
    id: 'personal',
    level: 'Level 1',
    name: 'Personal',
    detail: 'One person, in their own workspace.',
    price: 40,
    tone: 'paper',
    includesLabel: "What's included",
    features: [
      'Claude Haiku 5.5 and Claude Sonnet 5.5',
      'One workspace',
      'Projects and files',
      'Editor and terminal',
      'Git in the project',
      'Up to 3 coding sessions at a time',
      '2 GB of storage',
      'Approval before a change is applied',
    ],
  },
  {
    id: 'studio',
    level: 'Level 2',
    name: 'Studio',
    detail: 'Daily work on this computer.',
    price: 70,
    mark: 'Most popular',
    tone: 'paper',
    includesLabel: 'Everything in Personal, plus',
    features: [
      'Claude Opus 5.5',
      'Coding on this computer',
      'MCP servers you add',
      'Devices you sign in from',
      'A record of use',
      'Your own API key',
    ],
  },
  {
    id: 'office',
    level: 'Level 3',
    name: 'Office',
    detail: 'A group, with administration.',
    price: 100,
    mark: 'Best value',
    tone: 'ink',
    includesLabel: 'Everything in Studio, plus',
    features: [
      'Haiku 5.5, Sonnet 5.5, and Opus 5.5 for the organisation',
      'Users and departments',
      'Every workspace',
      'Backups and restore',
      'A GitHub connection',
      'Storage, CPU, and memory limits',
      'Usage for the organisation',
      'An audit log',
    ],
  },
]

export const ENTERPRISE = {
  id: 'enterprise',
  level: 'Custom',
  name: 'Enterprise',
  detail: 'A tailored quotation for your organisation.',
  includesLabel: 'Everything in Office, plus',
  features: ['Limits set for the organisation', 'A price agreed for that group', 'One line you add to this quotation'],
}

export const CREDIT_AMOUNTS = [50, 100, 200]

export function usd(amount: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(amount)
}
