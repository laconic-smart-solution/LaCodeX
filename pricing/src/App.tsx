import { useEffect, useState, type FormEvent } from 'react'
import { checkoutStatus, clearToken, currentUser, savedToken, startCheckout, type Account } from './api'
import { MODEL_CREDITS, creditsText, modelCredit, priceTokens, tokenLabel } from './credits'
import { PLANS } from './plans'
import { money, quotationSummary, type QuoteMode } from './quote'
import { downloadQuotation } from './quotationPdf'
import { notifyCheckoutOpener, openPayniCheckoutWindow, watchPayniPopup } from './payni'
import { SignIn } from './SignIn'

const LEVELS = ['LEVEL 1', 'LEVEL 2', 'LEVEL 3']

export default function App() {
  const [mode, setMode] = useState<QuoteMode>('plan')
  const [planName, setPlanName] = useState('Studio')
  const [planPrice, setPlanPrice] = useState(70)
  const [enterprisePrice, setEnterprisePrice] = useState('')
  const [enterpriseLine, setEnterpriseLine] = useState('')
  const [agreedPrice, setAgreedPrice] = useState(0)
  const [agreedLine, setAgreedLine] = useState('')
  const [category, setCategory] = useState('sonnet-5-5')
  const [creditAmount, setCreditAmount] = useState(0)
  const [creditPrice, setCreditPrice] = useState(0)
  const [creditLabel, setCreditLabel] = useState('')
  const [customCredits, setCustomCredits] = useState('')
  const [toast, setToast] = useState('')
  const [account, setAccount] = useState<Account | null>(null)
  const [signInOpen, setSignInOpen] = useState(false)
  const [paying, setPaying] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)

  const categoryData = modelCredit(category)
  const summary = quotationSummary({
    mode,
    plan: planName,
    planPrice,
    enterprisePrice: agreedPrice,
    enterpriseLine: agreedLine,
    creditLabel,
    creditPrice,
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

  function choosePlan(name: string, price: number) {
    setMode('plan')
    setPlanName(name)
    setPlanPrice(price)
  }

  function chooseCategory(next: string) {
    setCategory(next)
    setCreditAmount(0)
    setCreditPrice(0)
    setCreditLabel('')
    setCustomCredits('')
    if (mode === 'credit') choosePlan('Studio', 70)
  }

  function choosePackage(count: number, price: number) {
    const name = modelCredit(category).name
    setMode('credit')
    setCreditAmount(count)
    setCreditPrice(price)
    setCreditLabel(`${name}, ${tokenLabel(count)} tokens, ${creditsText(count)} credits`)
    setCustomCredits('')
    showToast(`${tokenLabel(count)} tokens, ${creditsText(count)} credits of ${name} selected.`)
  }

  function submitEnterprise(event: FormEvent) {
    event.preventDefault()
    const price = Number(enterprisePrice)
    if (!price || price <= 0) {
      showToast('Please enter a valid Enterprise price.')
      document.getElementById('enterprisePrice')?.focus()
      return
    }
    setMode('enterprise')
    setAgreedPrice(price)
    setAgreedLine(enterpriseLine.trim())
    setReviewOpen(true)
  }

  function useCustomAmount() {
    const amount = Number(customCredits)
    if (!amount || amount <= 0) {
      showToast('Enter a valid token amount.')
      return false
    }
    const count = Math.round(amount)
    const name = modelCredit(category).name
    const price = priceTokens(categoryData.id, count)
    setMode('credit')
    setCreditAmount(count)
    setCreditPrice(price)
    setCreditLabel(`${name}, ${tokenLabel(count)} tokens, ${creditsText(count)} credits`)
    showToast(`${tokenLabel(count)} tokens, ${creditsText(count)} credits of ${name} selected.`)
    return true
  }

  async function pay() {
    if (mode === 'enterprise' || summary.total <= 0) {
      showToast('Choose a plan or a token package first.')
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
      const result =
        mode === 'plan'
          ? await startCheckout({
              kind: 'plan',
              plan_id: PLANS.find((plan) => plan.name === planName)?.id,
              return_url: returnUrl,
            })
          : await startCheckout({
              kind: 'tokens',
              model_id: category,
              tokens: creditAmount,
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
      credits: mode === 'credit' ? { category, amount: creditAmount, price: creditPrice } : null,
    }
    console.log('Mock quotation:', details)
    try {
      await downloadQuotation(summary, mode === 'enterprise' ? agreedLine : '')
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
          <div className="eyebrow">✦ &nbsp; Laconic AI Workspace</div>
          <div className="brand">Laconic</div>
          <h1>
            Simple and flexible
            <br />
            workspace options for you
          </h1>
          <p>
            Whether you're working independently, building with a team, or managing an organisation, find the
            right workspace and credits for the way you work.
          </p>
          <div className="hero-note">Transparent pricing · Flexible credits · Built for teams</div>
        </header>

        <section className="section" id="plans">
          <div className="section-head">
            <div>
              <div className="section-kicker">01 / Workspace plans</div>
              <h2>Choose your workspace</h2>
              <p className="section-desc">Select a 30-day plan that matches how you work.</p>
            </div>
          </div>
          <div className="plan-grid">
            {PLANS.map((plan, index) => {
              const featured = plan.id === 'office'
              const selected = mode === 'plan' && planName === plan.name
              return (
                <article
                  key={plan.id}
                  className={['plan', featured ? 'featured' : '', selected ? 'selected' : ''].filter(Boolean).join(' ')}
                >
                  <div className="plan-top">
                    <span className="level">{LEVELS[index]}</span>
                    {plan.mark && <span className={featured ? 'plan-badge gold' : 'plan-badge'}>{plan.mark}</span>}
                  </div>
                  <h3>{plan.name}</h3>
                  <p className="plan-desc">{plan.detail}</p>
                  <div className="price">
                    <strong>${plan.price}</strong>
                    <span>USD</span>
                  </div>
                  <div className="duration">For 30 days</div>
                  <button
                    className="choose"
                    type="button"
                    onClick={() => {
                      choosePlan(plan.name, plan.price)
                      setReviewOpen(true)
                    }}
                  >
                    Choose {plan.name}
                  </button>
                  <hr className="feature-divider" />
                  <div className="feature-label">{plan.includesLabel}</div>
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
              <div className="section-kicker">02 / Tailored for your organisation</div>
              <h2>Need something more specific?</h2>
              <p className="section-desc">Build an Enterprise quotation around your organisation's requirements.</p>
            </div>
          </div>
          <div className="enterprise-card">
            <div className="enterprise-copy">
              <div className="enterprise-title">
                <div className="building">⌂</div>
                <h3>Enterprise</h3>
              </div>
              <p>A tailored quotation for your organisation. Everything in Office, plus:</p>
              <ul className="enterprise-list">
                <li>
                  <span className="check">✓</span> &nbsp; Limits set for the organisation
                </li>
                <li>
                  <span className="check">✓</span> &nbsp; A price agreed for that group
                </li>
                <li>
                  <span className="check">✓</span> &nbsp; One line you add to this quotation
                </li>
                <li>
                  <span className="check">✓</span> &nbsp; A quotation prepared around your needs
                </li>
              </ul>
            </div>
            <form className="enterprise-form" onSubmit={submitEnterprise}>
              <div>
                <label htmlFor="enterprisePrice">Agreed price, USD</label>
                <input
                  id="enterprisePrice"
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="e.g. 1200"
                  value={enterprisePrice}
                  onChange={(event) => setEnterprisePrice(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="enterpriseLine">A line for this quotation</label>
                <textarea
                  id="enterpriseLine"
                  placeholder="Describe the agreed scope or requirements..."
                  value={enterpriseLine}
                  onChange={(event) => setEnterpriseLine(event.target.value)}
                />
              </div>
              <button className="outline-btn" type="submit">
                Choose Enterprise
              </button>
            </form>
          </div>
        </section>

        <div className="section-rule" />

        <section className="section" id="credits">
          <div className="section-head">
            <div>
              <div className="section-kicker">03 / Flexible usage</div>
              <h2>Buy tokens</h2>
              <p className="section-desc">
                1,000 tokens equal 1 credit. Choose a model, then a package. A plan is not included.
              </p>
            </div>
          </div>
          <div className="credit-wrap">
            <div className="credit-head">
              <div>
                <div className="credit-title">
                  <div className="credit-icon">▤</div>
                  <div>
                    <h3>Token packages</h3>
                    <p>Choose a model, then a package.</p>
                  </div>
                </div>
              </div>
            </div>
            <div className="credit-tabs">
              {MODEL_CREDITS.map((item) => (
                <button
                  key={item.id}
                  className={item.id === category ? 'tab active' : 'tab'}
                  type="button"
                  onClick={() => chooseCategory(item.id)}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <div className="credit-category">
              <div className="category-head">
                <div>
                  <div className="category-name">
                    <span className="category-symbol">{categoryData.name.split(' ')[1]?.[0] ?? 'C'}</span>
                    <span>{categoryData.name}</span>
                  </div>
                  <p>{categoryData.description}</p>
                </div>
              </div>
              <div className="package-grid">
                {categoryData.packages.map((pkg) => {
                  const selected =
                    creditLabel ===
                    `${categoryData.name}, ${tokenLabel(pkg.tokens)} tokens, ${creditsText(pkg.tokens)} credits`
                  return (
                    <div key={pkg.tokens} className={selected ? 'package selected' : 'package'}>
                      {pkg.popular && <span className="popular">POPULAR</span>}
                      <div className="package-amount">{tokenLabel(pkg.tokens)}</div>
                      <div className="package-unit">tokens</div>
                      <div className="package-credits">{creditsText(pkg.tokens)} credits</div>
                      <div className="package-price">{money(pkg.price)}</div>
                      <button
                        type="button"
                        onClick={() => {
                          choosePackage(pkg.tokens, pkg.price)
                          setReviewOpen(true)
                        }}
                      >
                        Choose package
                      </button>
                    </div>
                  )
                })}
              </div>
              <div className="custom-credit">
                <div>
                  <label htmlFor="customCredits">Custom token amount</label>
                  <input
                    id="customCredits"
                    type="number"
                    min="1"
                    placeholder="Enter amount"
                    value={customCredits}
                    onChange={(event) => setCustomCredits(event.target.value)}
                  />
                </div>
                <button
                  className="outline-btn"
                  type="button"
                  onClick={() => {
                    if (useCustomAmount()) setReviewOpen(true)
                  }}
                >
                  Use custom amount
                </button>
              </div>
            </div>
          </div>
        </section>

        <footer className="footer">
          <span>© 2026 Laconic · AI Workspace</span>
          <span>Simple pricing. Flexible workspaces.</span>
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
                <div className="small-label">Quotation summary</div>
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
                  {paying ? 'Opening Payni…' : 'Pay with Payni'}
                </button>
                <button className="quiet" type="button" onClick={() => void generate()}>
                  Generate quotation
                </button>
                <div className="disclaimer">This is not a tax invoice.</div>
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
