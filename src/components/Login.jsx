import { useState } from 'react'
import { BRAND } from '../config'
import { Logo } from '../icons'
import { dataSource } from '../dataSource'

/**
 * Gate shown in place of the dashboard/worklist until the shared operator
 * password is entered. See server/session.js: one password for the whole
 * team, not individual accounts — this screen doesn't ask for a username
 * because the backend doesn't have one.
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
    const ok = await dataSource.login(password)
    if (!ok) {
      setError('Wrong password.')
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
          <label>
            Password
            <input
              autoFocus
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </label>
          {error && <p className="modal-error">{error}</p>}
          <button className="btn btn--primary" type="submit" disabled={submitting}>
            {submitting ? 'Checking…' : 'Log in'}
          </button>
        </form>
      </div>
    </div>
  )
}
