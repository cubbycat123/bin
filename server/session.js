// Dashboard session auth — separate from server/auth.js on purpose.
//
// server/auth.js proves a LoRaWAN network server is allowed to post sensor
// data; this proves a browser is allowed to read/operate the dashboard. Two
// different callers, two different trust models, so two different modules —
// same reasoning as auth.js's own header comment about not merging
// transport-specific auth into receiveUplink().
//
// Design: one shared operator password (BINSIGHT_DASHBOARD_SECRET), not
// per-user accounts. Logging in exchanges that password for a signed,
// expiring session token stored in an httpOnly cookie. There is no user
// table and no database involved — the token is self-verifying (HMAC), so
// "is this session valid" costs a signature check, not a lookup.
//
// Explicit limitation, worth stating plainly rather than glossing over: this
// is one shared credential behind which any number of people can sit, not
// distinct named-user identities. It stops a stranger on the internet from
// reading live bin data or issuing commands; it does not give you an audit
// trail of *which* team member did what, and it can't revoke one person's
// access without changing the password for everyone. See OVERNIGHT_SUMMARY.md
// for what that means against the pilot agreement's "5 named users" promise.
//
// The signing key is generated fresh at process start and never persisted,
// so every server restart invalidates all sessions (everyone has to log in
// again). That's a deliberate simplicity trade, not an oversight: it avoids
// a second secret to configure and a key-rotation story, at the cost of
// forcing a re-login after a deploy — acceptable for a shared dashboard
// password, not acceptable if this ever becomes per-user auth.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const ENV_VAR = 'BINSIGHT_DASHBOARD_SECRET'
const MIN_LENGTH = 12

export const SESSION_COOKIE = 'binsight_session'
const SESSION_TTL_MS = 12 * 60 * 60 * 1000 // one working shift

const signingKey = randomBytes(32)

/** Fail-loud startup check, same shape as auth.js's requireUplinkSecret(). */
export function requireDashboardSecret() {
  const secret = (process.env[ENV_VAR] ?? '').trim()

  if (!secret) {
    console.error(
      `\n[session] ${ENV_VAR} is not set — refusing to start.\n\n` +
        '  The dashboard (bin CRUD, live WebSocket feed) must not run without a\n' +
        '  login. Generate a secret and put it in .env:\n\n' +
        '    node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"\n\n' +
        `  Then add   ${ENV_VAR}=<that value>   to .env (see .env.example).\n`,
    )
    process.exit(1)
  }

  if (secret.length < MIN_LENGTH) {
    console.warn(
      `[session] ${ENV_VAR} is only ${secret.length} characters. Use at least ` +
        `${MIN_LENGTH} — everyone on the team types this one, so it should still be long.`,
    )
  }

  return secret
}

function secretsMatch(provided, expected) {
  const a = createHash('sha256').update(String(provided), 'utf8').digest()
  const b = createHash('sha256').update(String(expected), 'utf8').digest()
  return timingSafeEqual(a, b)
}

function sign(payload) {
  return createHmac('sha256', signingKey).update(payload).digest('base64url')
}

/** Password check + issue a session token. Returns null on a wrong password. */
export function login(password) {
  const expected = process.env[ENV_VAR] ?? ''
  if (!password || !secretsMatch(String(password), expected)) return null

  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_TTL_MS })).toString(
    'base64url',
  )
  return `${payload}.${sign(payload)}`
}

/** Verify a session token from a cookie. Returns true/false. */
export function verifySession(token) {
  if (!token || typeof token !== 'string') return false

  const dot = token.lastIndexOf('.')
  if (dot < 1) return false
  const payload = token.slice(0, dot)
  const signature = token.slice(dot + 1)

  const expected = sign(payload)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false

  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return typeof exp === 'number' && Date.now() < exp
  } catch {
    return false
  }
}

/**
 * Minimal cookie-header parser — just enough to pull one named value back
 * out. Not pulled in as a dependency because Express's req.cookies needs the
 * separate `cookie-parser` package, and the WebSocket upgrade request (see
 * verifyWsClient below) never gets Express middleware at all, so either way
 * something has to read the raw `Cookie` header by hand.
 */
export function readCookie(header, name) {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim())
      } catch {
        return null
      }
    }
  }
  return null
}

/** Express middleware: 401 unless the session cookie is present and valid. */
export function requireDashboardAuth(req, res, next) {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE)
  if (!verifySession(token)) {
    return res.status(401).json({ error: 'unauthorized — log in to the dashboard first' })
  }
  next()
}

/** ws's WebSocketServer `verifyClient` hook — rejects before the upgrade completes. */
export function verifyWsClient(info, callback) {
  const token = readCookie(info.req.headers.cookie, SESSION_COOKIE)
  if (!verifySession(token)) {
    return callback(false, 401, 'unauthorized')
  }
  callback(true)
}

export { ENV_VAR as DASHBOARD_SECRET_ENV, SESSION_TTL_MS }
