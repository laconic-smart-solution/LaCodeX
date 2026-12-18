import { type FormEvent, useState } from 'react'
import { saveToken, signIn, verifyCode } from './api'

export function SignIn({
  open,
  onClose,
  onSignedIn,
}: {
  open: boolean
  onClose: () => void
  onSignedIn: () => void
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!open) return null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (email) {
        const session = await verifyCode(email, code.trim())
        if (!session.otp_required && session.access_token) {
          saveToken(session.access_token)
          onSignedIn()
        }
        return
      }
      const session = await signIn(username.trim(), password)
      if (session.otp_required) {
        setEmail(session.email)
        return
      }
      saveToken(session.access_token)
      onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-back" role="presentation" onClick={onClose}>
      <form className="modal" role="dialog" aria-labelledby="sign-in-title" onClick={(event) => event.stopPropagation()} onSubmit={(event) => void submit(event)}>
        <h2 id="sign-in-title">{email ? 'Verification code' : 'Sign in'}</h2>
        <p>
          {email
            ? `Enter the code sent to ${email}.`
            : 'Use your Laconic AI Workspace username and password.'}
        </p>
        {email ? (
          <label>
            Code
            <input value={code} inputMode="numeric" autoComplete="one-time-code" onChange={(event) => setCode(event.target.value)} />
          </label>
        ) : (
          <>
            <label>
              Username
              <input value={username} autoComplete="username" onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label>
              Password
              <input type="password" value={password} autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} />
            </label>
          </>
        )}
        {error && <p className="modal-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {busy ? 'Signing in…' : email ? 'Verify' : 'Sign in'}
          </button>
        </div>
      </form>
    </div>
  )
}
