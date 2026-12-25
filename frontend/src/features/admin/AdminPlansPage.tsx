import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { isApiError } from '@/api/client';
import { pricingApi } from '@/api/endpoints';
import type { PricingContent, PricingPlan, PricingSection } from '@/api/endpoints/pricing';
import { queryKeys } from '@/api/queryKeys';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SelectNative } from '@/components/ui/select-native';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/i18n';
import { CURRENCIES, normalizeCurrency, replaceCurrencyCode } from '@/lib/currency';
import { openExternalLink, pricingUrl } from '@/lib/externalLinks';
import { useUiStore } from '@/stores/ui';

/** Keys of T whose value is plain text, so one field component can edit any of them. */
type TextKey<T> = { [K in keyof T]-?: T[K] extends string ? K : never }[keyof T] & string;

function Field({
  label,
  value,
  onChange,
  multiline,
  optional,
  type = 'text',
  min,
  max,
  step,
  hint,
  rows,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  optional?: boolean;
  type?: 'text' | 'number';
  min?: number;
  max?: number;
  step?: string;
  hint?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </label>
      {multiline ? (
        <Textarea
          id={id}
          rows={rows}
          value={value}
          required={!optional}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input
          id={id}
          type={type}
          min={min}
          max={max}
          step={step}
          value={value}
          required={!optional}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function TextField<T>({
  of,
  name,
  set,
  ...rest
}: {
  of: T;
  name: TextKey<T>;
  set: (patch: Partial<T>) => void;
  label: string;
  multiline?: boolean;
  optional?: boolean;
  hint?: string;
}) {
  return (
    <Field
      {...rest}
      value={of[name] as string}
      onChange={(value) => set({ [name]: value } as unknown as Partial<T>)}
    />
  );
}

/** Blank lines are kept while typing and dropped when the section is saved. */
function FeaturesField({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  return (
    <Field
      label="Features"
      hint="One feature per line."
      multiline
      rows={Math.max(4, value.length + 1)}
      value={value.join('\n')}
      onChange={(text) => onChange(text.split('\n'))}
    />
  );
}

const withoutBlanks = (lines: string[]) => lines.map((line) => line.trim()).filter(Boolean);

function clean(content: PricingContent): PricingContent {
  return {
    ...content,
    page: { ...content.page, currency: normalizeCurrency(content.page.currency) },
    plans: {
      ...content.plans,
      plans: content.plans.plans.map((plan) => ({ ...plan, features: withoutBlanks(plan.features) })),
    },
    enterprise: { ...content.enterprise, features: withoutBlanks(content.enterprise.features) },
  };
}

function newPlan(existing: PricingPlan[]): PricingPlan {
  const ids = new Set(existing.map((plan) => plan.id));
  let n = existing.length + 1;
  while (ids.has(`plan-${n}`)) n += 1;
  return {
    id: `plan-${n}`,
    level: `LEVEL ${existing.length + 1}`,
    name: 'New plan',
    detail: '',
    price: '0',
    badge: '',
    featured: false,
    includes_label: "What's included",
    features: [],
    button_label: 'Choose plan',
  };
}

function Section({
  title,
  description,
  dirty,
  saving,
  onSave,
  onDiscard,
  children,
}: {
  title: string;
  description: string;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  children: ReactNode;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !saving) onSave();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {children}
          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            {dirty && <span className="mr-auto text-xs text-muted-foreground">You have unsaved changes.</span>}
            <Button type="button" variant="outline" disabled={!dirty || saving} onClick={onDiscard}>
              Discard
            </Button>
            <Button type="submit" disabled={!dirty || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}

export function AdminPlansPage() {
  const { t } = useI18n();
  const query = useQuery({ queryKey: queryKeys.pricing, queryFn: () => pricingApi.get() });
  const siteUrl = pricingUrl();

  return (
    <div className="mx-auto max-w-[1100px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('admin.plans')}</h1>
          <p className="text-sm text-muted-foreground">{t('admin.plansSubtitle')}</p>
        </div>
        {siteUrl && (
          <Button variant="outline" size="sm" onClick={() => openExternalLink(siteUrl)}>
            <ExternalLink className="mr-1 h-4 w-4" /> {t('admin.openPricing')}
          </Button>
        )}
      </div>
      {query.isPending ? (
        <LoadingState label="Loading plans…" />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <PlansEditor saved={query.data} />
      )}
    </div>
  );
}

function PlansEditor({ saved }: { saved: PricingContent }) {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  // Only edited sections are held here, so a background refresh cannot overwrite typing.
  const [drafts, setDrafts] = useState<Partial<PricingContent>>({});
  const content: PricingContent = { ...saved, ...drafts };
  const { page, plans, enterprise, credit } = content;
  const currency = normalizeCurrency(page.currency);

  const save = useMutation({
    mutationFn: (section: PricingSection) => pricingApi.update(section, clean(content)[section]),
    onSuccess: (next, section) => {
      queryClient.setQueryData(queryKeys.pricing, next);
      discard(section);
      addToast({ title: 'Pricing page updated', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not save',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  function edit<S extends PricingSection>(section: S) {
    return (patch: Partial<PricingContent[S]>) =>
      setDrafts((d) => ({ ...d, [section]: { ...(d[section] ?? saved[section]), ...patch } }));
  }
  function discard(section: PricingSection) {
    setDrafts((d) => {
      const next = { ...d };
      delete next[section];
      return next;
    });
  }
  const sectionProps = (section: PricingSection) => ({
    dirty: Boolean(drafts[section]),
    saving: save.isPending,
    onSave: () => save.mutate(section),
    onDiscard: () => discard(section),
  });

  const editPage = edit('page');
  const editPlans = edit('plans');
  const editEnterprise = edit('enterprise');
  const editCredit = edit('credit');

  const changeCurrency = (next: string) => {
    const code = normalizeCurrency(next);
    if (code === currency) return;
    editPage({ currency: code });
    editEnterprise({ price_label: replaceCurrencyCode(enterprise.price_label, currency, code) });
    editCredit({
      card_description: replaceCurrencyCode(credit.card_description, currency, code),
      amount_label: replaceCurrencyCode(credit.amount_label, currency, code),
    });
  };

  const saveCurrency = useMutation({
    mutationFn: async () => {
      const next = clean(content);
      await pricingApi.update('page', next.page);
      if (drafts.enterprise) await pricingApi.update('enterprise', next.enterprise);
      if (drafts.credit) return pricingApi.update('credit', next.credit);
      return pricingApi.get();
    },
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.pricing, next);
      discard('page');
      discard('enterprise');
      discard('credit');
      addToast({ title: 'Pricing page updated', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not save',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const setPlan = (index: number, patch: Partial<PricingPlan>) =>
    editPlans({ plans: plans.plans.map((plan, i) => (i === index ? { ...plan, ...patch } : plan)) });
  const movePlan = (index: number, by: number) => {
    const next = [...plans.plans];
    const [plan] = next.splice(index, 1);
    if (plan) next.splice(index + by, 0, plan);
    editPlans({ plans: next });
  };
  const removePlan = (index: number) => {
    const next = plans.plans.filter((_, i) => i !== index);
    editPlans({
      plans: next,
      selected_plan_id: next.some((p) => p.id === plans.selected_plan_id) ? plans.selected_plan_id : null,
    });
  };

  const dot = (section: PricingSection) =>
    drafts[section] ? <span aria-label="unsaved" className="ml-1.5 h-1.5 w-1.5 rounded-full bg-primary" /> : null;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Currency</CardTitle>
          <CardDescription>Prices, top-ups, and checkout use this currency.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <label htmlFor="pricing-currency" className="text-xs font-medium">
              Currency
            </label>
            <SelectNative
              id="pricing-currency"
              value={currency}
              onChange={(e) => changeCurrency(e.target.value)}
            >
              {CURRENCIES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </SelectNative>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            {(drafts.page || drafts.enterprise || drafts.credit) && (
              <span className="mr-auto text-xs text-muted-foreground">You have unsaved changes.</span>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={!(drafts.page || drafts.enterprise || drafts.credit) || saveCurrency.isPending}
              onClick={() => {
                discard('page');
                discard('enterprise');
                discard('credit');
              }}
            >
              Discard
            </Button>
            <Button
              type="button"
              disabled={!drafts.page || saveCurrency.isPending}
              onClick={() => saveCurrency.mutate()}
            >
              {saveCurrency.isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="plans">
        <TabsList>
          <TabsTrigger value="plans">Workspace plans{dot('plans')}</TabsTrigger>
          <TabsTrigger value="enterprise">Enterprise{dot('enterprise')}</TabsTrigger>
          <TabsTrigger value="credit">Top up Credit{dot('credit')}</TabsTrigger>
        </TabsList>

        <TabsContent value="plans" className="mt-4">
          <Section
            title="Workspace plans"
            description="Section 1 of the pricing page. Prices here are also what checkout charges."
            {...sectionProps('plans')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <TextField of={plans} name="kicker" set={editPlans} label="Small heading" />
              <TextField of={plans} name="title" set={editPlans} label="Title" />
            </div>
            <TextField of={plans} name="description" set={editPlans} label="Description" multiline />
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Plan length, days"
                type="number"
                min={1}
                max={366}
                value={plans.duration_days ? String(plans.duration_days) : ''}
                onChange={(value) => editPlans({ duration_days: Number(value) })}
              />
              <div className="space-y-1.5">
                <label htmlFor="selected-plan" className="text-xs font-medium">
                  Preselected plan
                </label>
                <SelectNative
                  id="selected-plan"
                  value={plans.selected_plan_id ?? ''}
                  onChange={(e) => editPlans({ selected_plan_id: e.target.value || null })}
                >
                  <option value="">None</option>
                  {plans.plans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name || plan.id}
                    </option>
                  ))}
                </SelectNative>
              </div>
            </div>

            {plans.plans.map((plan, index) => {
              const set = (patch: Partial<PricingPlan>) => setPlan(index, patch);
              return (
                <fieldset key={plan.id} className="space-y-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold">{plan.name || 'Plan'}</h4>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Move ${plan.name} up`}
                        disabled={index === 0}
                        onClick={() => movePlan(index, -1)}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Move ${plan.name} down`}
                        disabled={index === plans.plans.length - 1}
                        onClick={() => movePlan(index, 1)}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${plan.name}`}
                        disabled={plans.plans.length === 1}
                        onClick={() => removePlan(index)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-4 md:grid-cols-3">
                    <TextField of={plan} name="name" set={set} label="Name" />
                    <Field
                      label={`Price, ${currency}`}
                      type="number"
                      min={0}
                      max={100000}
                      step="0.01"
                      value={plan.price}
                      onChange={(price) => set({ price })}
                    />
                    <TextField of={plan} name="level" set={set} label="Level" />
                    <TextField of={plan} name="badge" set={set} label="Badge" optional />
                    <TextField of={plan} name="button_label" set={set} label="Button text" />
                    <TextField of={plan} name="includes_label" set={set} label="Features heading" />
                  </div>
                  <TextField of={plan} name="detail" set={set} label="Description" multiline />
                  <FeaturesField value={plan.features} onChange={(features) => set({ features })} />
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={plan.featured}
                      onChange={(e) => set({ featured: e.target.checked })}
                    />
                    Dark card style
                  </label>
                </fieldset>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={plans.plans.length >= 12}
              onClick={() => editPlans({ plans: [...plans.plans, newPlan(plans.plans)] })}
            >
              <Plus className="mr-1 h-4 w-4" /> Add plan
            </Button>
          </Section>
        </TabsContent>

        <TabsContent value="enterprise" className="mt-4">
          <Section
            title="Enterprise"
            description="Section 2 of the pricing page."
            {...sectionProps('enterprise')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <TextField of={enterprise} name="kicker" set={editEnterprise} label="Small heading" />
              <TextField of={enterprise} name="title" set={editEnterprise} label="Title" />
            </div>
            <TextField of={enterprise} name="description" set={editEnterprise} label="Description" multiline />
            <TextField of={enterprise} name="name" set={editEnterprise} label="Card title" />
            <TextField of={enterprise} name="detail" set={editEnterprise} label="Card description" multiline />
            <FeaturesField value={enterprise.features} onChange={(features) => editEnterprise({ features })} />
            <div className="grid gap-4 md:grid-cols-2">
              <TextField of={enterprise} name="price_label" set={editEnterprise} label="Price field label" />
              <TextField
                of={enterprise}
                name="price_placeholder"
                set={editEnterprise}
                label="Price field example"
                optional
              />
              <TextField of={enterprise} name="note_label" set={editEnterprise} label="Note field label" />
              <TextField
                of={enterprise}
                name="note_placeholder"
                set={editEnterprise}
                label="Note field example"
                optional
              />
              <TextField of={enterprise} name="button_label" set={editEnterprise} label="Button text" />
            </div>
          </Section>
        </TabsContent>

        <TabsContent value="credit" className="mt-4">
          <Section
            title="Top up Credit"
            description="Section 3 of the pricing page, and the popup that opens before payment."
            {...sectionProps('credit')}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <TextField of={credit} name="kicker" set={editCredit} label="Small heading" />
              <TextField of={credit} name="title" set={editCredit} label="Title" />
            </div>
            <TextField of={credit} name="description" set={editCredit} label="Description" multiline />
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label={`Smallest top-up, ${currency}`}
                type="number"
                min={1}
                max={100000}
                step="0.01"
                value={credit.min_amount}
                onChange={(min_amount) => editCredit({ min_amount })}
              />
              <Field
                label={`Largest top-up, ${currency}`}
                type="number"
                min={1}
                max={100000}
                step="0.01"
                value={credit.max_amount}
                onChange={(max_amount) => editCredit({ max_amount })}
              />
              <TextField of={credit} name="card_title" set={editCredit} label="Card title" />
              <TextField of={credit} name="card_description" set={editCredit} label="Card description" />
              <TextField of={credit} name="amount_label" set={editCredit} label="Amount field label" />
              <TextField
                of={credit}
                name="amount_placeholder"
                set={editCredit}
                label="Amount field example"
                optional
              />
              <TextField of={credit} name="button_label" set={editCredit} label="Button text" />
              <TextField of={credit} name="summary_label" set={editCredit} label="Popup heading" />
              <TextField of={credit} name="pay_label" set={editCredit} label="Pay button text" />
              <TextField of={credit} name="quotation_label" set={editCredit} label="Quotation button text" />
              <TextField of={credit} name="disclaimer" set={editCredit} label="Disclaimer" />
            </div>
          </Section>
        </TabsContent>
      </Tabs>

      <details>
        <summary className="mb-4 cursor-pointer text-sm font-medium">Page header and footer</summary>
        <Section
          title="Page header and footer"
          description="The text above and below the three sections."
          {...sectionProps('page')}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <TextField of={page} name="eyebrow" set={editPage} label="Small heading" />
            <TextField of={page} name="brand" set={editPage} label="Brand" />
          </div>
          <TextField
            of={page}
            name="headline"
            set={editPage}
            label="Headline"
            multiline
            hint="A new line here is a new line on the page."
          />
          <TextField of={page} name="intro" set={editPage} label="Introduction" multiline />
          <TextField of={page} name="note" set={editPage} label="Line under the introduction" />
          <div className="grid gap-4 md:grid-cols-2">
            <TextField of={page} name="footer_left" set={editPage} label="Footer, left" />
            <TextField of={page} name="footer_right" set={editPage} label="Footer, right" />
          </div>
        </Section>
      </details>
    </div>
  );
}
