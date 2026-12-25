import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { checkoutStatus, clearToken, currentUser, pricingContent, savedToken, startCheckout, type Account } from './api'
import { currencySymbol, normalizeCurrency } from './currency'
import { usd, type PricingContent } from './plans'
import { money, quotationSummary, type QuoteMode } from './quote'
import { downloadQuotation } from './quotationPdf'
import { notifyCheckoutOpener, openPayniCheckoutWindow, watchPayniPopup } from './payni'
import { SignIn } from './SignIn'

export default function App() {
  const [content, setContent] = useState<PricingContent | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(() => {
    setFailed(false)
    pricingContent()
      .then(setContent)
      .catch(() => setFailed(true))
  }, [])

  useEffect(load, [load])

  if (content) return <PricingPage content={content} />
  return (
    <div className="shell">
      <main className="page page-status" aria-live="polite">
        {failed ? (
          <>
            <p>Prices could not be loaded.</p>
            <button className="outline-btn" type="button" onClick={load}>
              Try again
            </button>
          </>
        ) : (
          <p>Loading prices…</p>
        )}
      </main>
    </div>
  )
}

function PricingPage({ content }: { content: PricingContent }) {
  const { page, plans, enterprise, credit } = content
  const currency = normalizeCurrency(page.currency)
  const symbol = currencySymbol(currency)
  const selectedPlan = plans.plans.find((plan) => plan.id === plans.selected_plan_id)
  const creditMin = Number(credit.min_amount)
  const creditMax = Number(credit.max_amount)
  const [mode, setMode] = useState<QuoteMode>('plan')
  const planName = selectedPlan?.name ?? ''
  const planPrice = Number(selectedPlan?.price ?? 0)
  const [enterprisePrice, setEnterprisePrice] = useState('')
  const [enterpriseLine, setEnterpriseLine] = useState('')
  const agreedPrice = 0
  const agreedLine = ''
  const [creditPrice, setCreditPrice] = useState(0)
  const [creditLabel, setCreditLabel] = useState('')
  const [typedCredit, setTypedCredit] = useState('')
  const [toast, setToast] = useState('')
  const [account, setAccount] = useState<Account | null>(null)
  const [signInOpen, setSignInOpen] = useState(false)
  const [paying, setPaying] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)

  const summary = quotationSummary({
    mode,
    plan: planName,
    planPrice,
    planDays: plans.duration_days,
    enterprisePrice: agreedPrice,
    enterpriseLine: agreedLine,
    creditLabel,
    creditPrice,
    currency,
  })

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!savedToken()) return
    let gone = false
    currentUser()
      .then((user) => {
        if (!gone) setAccount(user)
      })
      .catch(() => clearToken())
    const reference = new URLSearchParams(window.location.search).get('checkout')
    if (reference && window.opener) {
      notifyCheckoutOpener(reference)
      return
    }
    if (reference) {
      checkoutStatus(reference)
        .then((row) => {
          if (!gone) showToast(paid(row.status) ? 'Payment received.' : 'Payment is still pending in Payni.')
        })
        .catch(() => undefined)
    }
    return () => {
      gone = true
    }
  }, [])

  function paid(status: string) {
    return ['SUCCESS', 'PAID', 'COMPLETED', 'COMPLETE'].includes(status.toUpperCase())
  }

  function showToast(message: string) {
    setToast(message)
  }

  function submitEnterprise(event: FormEvent) {
    event.preventDefault()
    showToast('Coming soon')
  }

  function useTypedCredit() {
    const amount = Number(typedCredit)
    if (!Number.isFinite(amount) || amount < creditMin || amount > creditMax) {
      showToast(`Enter a credit amount from ${usd(creditMin)} to ${usd(creditMax)} ${currency}.`)
      document.getElementById('typedCredit')?.focus()
      return false
    }
    const price = Math.round(amount * 100) / 100
    setMode('credit')
    setCreditPrice(price)
    setCreditLabel(`Top up credit, ${money(price, currency)}`)
    showToast(`${money(price, currency)} of credit selected.`)
    return true
  }

  async function pay() {
    if (mode !== 'credit' || summary.total <= 0) {
      showToast('Enter a credit amount first.')
      return
    }
    if (!account) {
      setSignInOpen(true)
      return
    }
    const popup = openPayniCheckoutWindow('about:blank')
    if (!popup) {
      showToast('The browser blocked the Payni window. Allow pop-ups for this site and try again.')
      return
    }
    setPaying(true)
    try {
      const returnUrl = window.location.href.split('?')[0]
      const result = await startCheckout({
        kind: 'credit',
        amount: creditPrice,
        return_url: returnUrl,
      })
      popup.location.href = result.redirect_url
      showToast('Complete payment in the Payni window.')
      let stopWatch = () => {}
      stopWatch = watchPayniPopup(popup, () => {
        stopWatch()
        checkoutStatus(result.reference)
          .then((row) => showToast(paid(row.status) ? 'Payment received.' : 'Payment is still pending in Payni.'))
          .catch(() => undefined)
      })
    } catch (err) {
      popup.close()
      showToast(err instanceof Error ? err.message : 'Payni checkout could not be started.')
    } finally {
      setPaying(false)
    }
  }

  async function generate() {
    const details = {
      type: mode,
      plan: mode === 'plan' ? planName : null,
      enterprise: mode === 'enterprise' ? { price: agreedPrice, description: agreedLine } : null,
      credits: mode === 'credit' ? { amount: creditPrice, price: creditPrice } : null,
    }
    console.log('Mock quotation:', details)
    try {
      await downloadQuotation(summary, mode === 'enterprise' ? agreedLine : '', credit.disclaimer)
      showToast('Quotation preview generated.')
    } catch {
      showToast('The quotation could not be prepared. Try again.')
    }
  }

  return (
    <div className="shell">
      <main className="page">
        <div className="account-bar">
          {account ? (
            <>
              <span>{account.display_name}</span>
              <button
                type="button"
                onClick={() => {
                  clearToken()
                  setAccount(null)
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setSignInOpen(true)}>
              Sign in
            </button>
          )}
        </div>
        <header className="hero">
          <div className="eyebrow">✦ &nbsp; {page.eyebrow}</div>
          <div className="brand">{page.brand}</div>
          <h1 className="headline">{page.headline}</h1>
          <p>{page.intro}</p>
          <div className="hero-note">{page.note}</div>
        </header>

        <section className="section" id="plans">
          <div className="section-head">
            <div>
              <div className="section-kicker">{plans.kicker}</div>
              <h2>{plans.title}</h2>
              <p className="section-desc">{plans.description}</p>
            </div>
          </div>
          <div className="plan-grid">
            {plans.plans.map((plan) => {
              const featured = plan.featured
              const selected = mode === 'plan' && plan.id === plans.selected_plan_id
              return (
                <article
                  key={plan.id}
                  className={['plan', featured ? 'featured' : '', selected ? 'selected' : ''].filter(Boolean).join(' ')}
                >
                  <div className="plan-top">
                    <span className="level">{plan.level}</span>
                    {plan.badge && <span className={featured ? 'plan-badge gold' : 'plan-badge'}>{plan.badge}</span>}
                  </div>
                  <h3>{plan.name}</h3>
                  <p className="plan-desc">{plan.detail}</p>
                  <div className="price">
                    <strong>{symbol}{usd(plan.price)}</strong>
                    <span>{currency}</span>
                  </div>
                  <div className="duration">For {plans.duration_days} days</div>
                  <button
                    className="choose"
                    type="button"
                    onClick={() => showToast('Coming soon')}
                  >
                    {plan.button_label}
                  </button>
                  <hr className="feature-divider" />
                  <div className="feature-label">{plan.includes_label}</div>
                  <ul className="features">
                    {plan.features.map((feature) => (
                      <li key={feature}>
                        <span className="check">✓</span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                </article>
              )
            })}
          </div>
        </section>

        <div className="section-rule" />

        <section className="section" id="enterprise">
          <div className="section-head">
            <div>
              <div className="section-kicker">{enterprise.kicker}</div>
              <h2>{enterprise.title}</h2>
              <p className="section-desc">{enterprise.description}</p>
            </div>
          </div>
          <div className="enterprise-card">
            <div className="enterprise-copy">
              <div className="enterprise-title">
                <div className="building">⌂</div>
                <h3>{enterprise.name}</h3>
              </div>
              <p>{enterprise.detail}</p>
              <ul className="enterprise-list">
                {enterprise.features.map((feature) => (
                  <li key={feature}>
                    <span className="check">✓</span> &nbsp; {feature}
                  </li>
                ))}
              </ul>
            </div>
            <form className="enterprise-form" onSubmit={submitEnterprise}>
              <div>
                <label htmlFor="enterprisePrice">{enterprise.price_label}</label>
                <input
                  id="enterprisePrice"
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder={enterprise.price_placeholder}
                  value={enterprisePrice}
                  onChange={(event) => setEnterprisePrice(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="enterpriseLine">{enterprise.note_label}</label>
                <textarea
                  id="enterpriseLine"
                  placeholder={enterprise.note_placeholder}
                  value={enterpriseLine}
                  onChange={(event) => setEnterpriseLine(event.target.value)}
                />
              </div>
              <button className="outline-btn" type="submit">
                {enterprise.button_label}
              </button>
            </form>
          </div>
        </section>

        <div className="section-rule" />

        <section className="section" id="credits">
          <div className="section-head">
            <div>
              <div className="section-kicker">{credit.kicker}</div>
              <h2>{credit.title}</h2>
              <p className="section-desc">{credit.description}</p>
            </div>
          </div>
          <div className="credit-wrap">
            <div className="credit-head">
              <div>
                <div className="credit-title">
                  <div className="credit-icon">▤</div>
                  <div>
                    <h3>{credit.card_title}</h3>
                    <p>{credit.card_description}</p>
                  </div>
                </div>
              </div>
            </div>
            <form
              className="custom-credit"
              onSubmit={(event) => {
                event.preventDefault()
                if (useTypedCredit()) setReviewOpen(true)
              }}
            >
              <div>
                <label htmlFor="typedCredit">{credit.amount_label}</label>
                <input
                  id="typedCredit"
                  type="number"
                  min={creditMin}
                  max={creditMax}
                  step="0.01"
                  placeholder={credit.amount_placeholder}
                  value={typedCredit}
                  onChange={(event) => setTypedCredit(event.target.value)}
                />
              </div>
              <button className="outline-btn" type="submit">
                {credit.button_label}
              </button>
            </form>
          </div>
        </section>

        <footer className="footer">
          <span>{page.footer_left}</span>
          <span>{page.footer_right}</span>
        </footer>
      </main>
      <div className={toast ? 'toast show' : 'toast'}>{toast || 'Quotation preview generated.'}</div>
      {reviewOpen && (
        <div className="modal-back" role="presentation" onClick={() => setReviewOpen(false)}>
          <div
            className="review-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" className="review-close" aria-label="Close" onClick={() => setReviewOpen(false)}>
              ×
            </button>
            <div className="summary">
              <div>
                <div className="small-label">{credit.summary_label}</div>
                <h3 id="review-title">{summary.title}</h3>
                <div className="summary-lines">
                  <span>
                    Plan: <strong>{summary.planText}</strong>
                  </span>
                  <span>
                    Duration: <strong>{summary.duration}</strong>
                  </span>
                  <span>{summary.extra}</span>
                </div>
              </div>
              <div className="summary-total">
                <span>Total quotation</span>
                <strong>{summary.totalText}</strong>
                <button type="button" onClick={() => void pay()} disabled={paying}>
                  {paying ? 'Opening Payni…' : credit.pay_label}
                </button>
                <button className="quiet" type="button" onClick={() => void generate()}>
                  {credit.quotation_label}
                </button>
                <div className="disclaimer">{credit.disclaimer}</div>
              </div>
            </div>
          </div>
        </div>
      )}
      <SignIn
        open={signInOpen}
        onClose={() => setSignInOpen(false)}
        onSignedIn={() => {
          setSignInOpen(false)
          currentUser()
            .then(setAccount)
            .catch(() => showToast('Signed in, but the account could not be loaded.'))
        }}
      />
    </div>
  )
}
