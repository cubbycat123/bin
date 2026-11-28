import { useEffect, useRef, useState } from 'react'
import { BRAND } from '../config'
import { Logo } from '../icons'
import { dataSource } from '../dataSource'
import { useDocumentTitle } from '../hooks'

const FAILURE_MESSAGES = {
  wrong: 'Wrong password.',
  'rate-limited': 'Too many attempts. Wait a few minutes, then try again.',
  network: "Can't reach the server. Check your connection and try again.",
  server: 'The server had a problem. Try again in a moment.',
  cookies:
    'The password was right, but this browser is blocking cookies, so it can’t stay signed in. Allow cookies for this site (or leave private browsing), then try again.',
  disabled: 'Password sign-in is turned off on this server. Use Google instead.',
}

// Why a Google sign-in came back without signing in: the server redirects
// here with ?auth_error=<code> (see server/index.js).
const GOOGLE_ERRORS = {
  cancelled: 'Google sign-in was cancelled.',
  'not-allowed':
    "The Google account you chose doesn't have access to Binlet. Pick a different account, or ask a supervisor to add yours.",
  unverified: "That Google account's email address isn't verified yet. Verify it with Google, then try again.",
  expired: 'Sign-in took too long, or the server restarted in the middle of it. Try again.',
  failed: "Google sign-in didn't work. Try again in a moment.",
  'rate-limited': 'Too many sign-in attempts from this network. Wait a few minutes, then try again.',
  unavailable: "Google sign-in isn't set up on this server.",
}

/** Pulls ?auth_error=… out of the address (so a reload doesn't show it again). */
function takeAuthError() {
  const url = new URL(window.location.href)
  const code = url.searchParams.get('auth_error')
  if (!code) return null
  url.searchParams.delete('auth_error')
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  return GOOGLE_ERRORS[code] ?? GOOGLE_ERRORS.failed
}

/** Google's "G", in its own colours, as Google's sign-in branding asks. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/**
 * Shown in place of every page until someone signs in. Two ways in, whichever
 * the server has turned on (GET /api/auth/methods):
 *
 *  - Google: each person signs in with their own account, and only accounts a
 *    supervisor listed get in (server/google.js). The usual way.
 *  - A shared password per role (server/session.js), for sites without Google
 *    accounts. No username: which password was typed decides the role.
 *
 * After signing in, the page that was asked for opens: a link to a bin's page
 * leads to that bin, not to the dashboard.
 */
export default function Login() {
  useDocumentTitle('Sign in')
  const [methods, setMethods] = useState(null) // null while asking the server
  const [password, setPassword] = useState('')
  const [error, setError] = useState(() => takeAuthError())
  const [fieldError, setFieldError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [redirecting, setRedirecting] = useState(false)
  const passwordRef = useRef(null)
  const cookiesOff = typeof navigator !== 'undefined' && navigator.cookieEnabled === false

  useEffect(() => {
    let cancelled = false
    dataSource.authMethods().then((m) => {
      if (!cancelled) setMethods(m)
    })
    // Back from Google's page via the browser's Back button: the page comes
    // back from the cache with the button still saying "Opening Google…".
    const onShow = (event) => {
      if (event.persisted) setRedirecting(false)
    }
    window.addEventListener('pageshow', onShow)
    return () => {
      cancelled = true
      window.removeEventListener('pageshow', onShow)
    }
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    if (submitting) return
    if (!password) {
      setFieldError('Enter the password.')
      passwordRef.current?.focus()
      return
    }

    setSubmitting(true)
    setError(null)
    setFieldError(null)
    // login() never rejects, so the button can't get stuck on "Checking…".
    const result = await dataSource.login(password)
    if (!result.ok) {
      const base = FAILURE_MESSAGES[result.reason] ?? FAILURE_MESSAGES.server
      setError(result.reason === 'rate-limited' && result.message ? `Too many attempts. ${result.message}` : base)
      setSubmitting(false)
      if (result.reason === 'wrong') passwordRef.current?.select()
    }
    // On success, sensorApi flips status.connection away from 'unauthorized'
    // and main.jsx re-renders into the real app — nothing else to do here.
  }

  const returnTo = window.location.pathname + window.location.search
  const showGoogle = methods?.google
  const showPassword = methods ? methods.password : false

  return (
    <div className="login-screen">
      <div className="fleet-empty login-card">
        <span className="fleet-empty-badge">
          <Logo width={30} height={30} />
        </span>
        <h1 className="login-title">Sign in to {BRAND.name}</h1>
        <p className="fleet-empty-lead login-lead">
          {methods === null
            ? ' '
            : showGoogle
              ? 'Use the Google account your supervisor added.'
              : 'Enter the dashboard password to continue.'}
        </p>

        {cookiesOff && (
          <p className="modal-error login-notice" role="alert">
            This browser is blocking cookies. {BRAND.name} needs one to keep you signed in: allow cookies
            for this site, then reload.
          </p>
        )}

        {error && (
          <p className="modal-error login-notice" role="alert">
            {error}
          </p>
        )}

        {showGoogle && (
          <a
            className={`google-btn${redirecting ? ' google-btn--busy' : ''}`}
            href={dataSource.googleSignInUrl(returnTo)}
            aria-disabled={redirecting || undefined}
            onClick={(event) => {
              if (redirecting) event.preventDefault()
              else setRedirecting(true)
            }}
          >
            <GoogleMark />
            <span>{redirecting ? 'Opening Google…' : 'Continue with Google'}</span>
          </a>
        )}

        {showGoogle && showPassword && (
          <div className="login-divider" role="separator">
            <span>or use a password</span>
          </div>
        )}

        {showPassword && (
          <form onSubmit={submit} className="modal-form login-form" noValidate>
            {/* Password managers look for a username field to file the password
                under. There isn't one, so this hidden field names the site. */}
            <input type="text" name="username" autoComplete="username" value="Binlet" readOnly hidden />
            <label>
              Password
              <input
                ref={passwordRef}
                autoFocus={!showGoogle}
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (fieldError) setFieldError(null)
                }}
                placeholder="••••••••"
                maxLength={256}
                required
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? 'password-error' : undefined}
              />
              {fieldError && (
                <span className="field-error" id="password-error">
                  {fieldError}
                </span>
              )}
            </label>
            <button
              className={showGoogle ? 'btn btn--ghost' : 'btn btn--primary'}
              type="submit"
              disabled={submitting}
            >
              {submitting ? 'Checking…' : 'Log in'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
