import { useState } from 'react'
import { BRAND } from '../config'
import { Logo } from '../icons'
import { dataSource } from '../dataSource'

const FAILURE_MESSAGES = {
  wrong: 'Wrong password.',
  'rate-limited': 'Too many attempts. Wait a few minutes, then try again.',
  network: "Can't reach the server. Check your connection and try again.",
  server: 'The server had a problem. Try again in a moment.',
}

/**
 * Gate shown in place of the dashboard/worklist until a password is entered.
 * See server/session.js: one password per role (supervisor, crew), not
 * individual accounts — this screen doesn't ask for a username because the
 * backend doesn't have one. Which password was typed decides what you get.
 */
export default function Login() {
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (!password || submitting) return

    setSubmitting(true)
    setError(null)
    // login() never rejects, so the button can't get stuck on "Checking…".
    const result = await dataSource.login(password)
    if (!result.ok) {
      setError(FAILURE_MESSAGES[result.reason] ?? FAILURE_MESSAGES.server)
      setSubmitting(false)
    }
    // On success, sensorApi flips status.connection away from 'unauthorized'
    // and main.jsx re-renders into the real app — nothing else to do here.
  }

  return (
    <div className="login-screen">
      <div className="fleet-empty login-card">
        <span className="fleet-empty-badge">
          <Logo width={30} height={30} />
        </span>
        <h2>{BRAND.name}</h2>
        <p className="fleet-empty-lead">Enter the dashboard password to continue.</p>

        <form onSubmit={submit} className="modal-form login-form">
          {/* Password managers look for a username field to file the password
              under. There isn't one, so this hidden field names the site. */}
          <input type="text" name="username" autoComplete="username" value="BinSight" readOnly hidden />
          <label>
            Password
            <input
              autoFocus
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </label>
          {error && (
            <p className="modal-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn--primary" type="submit" disabled={submitting}>
            {submitting ? 'Checking…' : 'Log in'}
          </button>
        </form>
      </div>
    </div>
  )
}
