// Dashboard session auth — separate from server/auth.js on purpose.
//
// server/auth.js proves a LoRaWAN network server is allowed to post sensor
// data; this proves a browser is allowed to read/operate the dashboard. Two
// different callers, two different trust models, so two different modules —
// same reasoning as auth.js's own header comment about not merging
// transport-specific auth into receiveUplink().
//
// Design: two shared passwords, one per ROLE, not per-user accounts.
//
//   BINSIGHT_DASHBOARD_SECRET  -> role "supervisor": everything.
//   BINSIGHT_CREW_SECRET       -> role "crew" (optional): see the bins and mark
//                                 them emptied. Cannot register or delete bins
//                                 or create demo data. Meant for the phones the
//                                 collection crews carry — the devices most
//                                 likely to be lost or shared.
//
// Logging in exchanges the password for a signed, expiring session token kept
// in an httpOnly cookie. The token is self-verifying (HMAC) and carries its
// role and a random session id, so checking one costs a signature check, not a
// database lookup. The only server-side state is a small in-memory list of
// session ids that were logged out early (see revokeSession).
//
// Explicit limitation, worth stating plainly rather than glossing over: each
// role is still one shared credential behind which any number of people can
// sit. It stops a stranger on the internet from reading live bin data or
// issuing commands, and it keeps crew phones from doing supervisor things; it
// does not give you an audit trail of *which* team member did what, and it
// can't revoke one person's access without changing that role's password.
//
// The signing key is generated fresh at process start and never persisted,
// so every server restart invalidates all sessions (everyone has to log in
// again). That's a deliberate simplicity trade, not an oversight: it avoids
// a second secret to configure and a key-rotation story, at the cost of
// forcing a re-login after a deploy. It also means the revoked-session list
// never has to survive a restart — a restart already revoked everything.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { IS_PRODUCTION } from './env.js'

const ENV_VAR = 'BINSIGHT_DASHBOARD_SECRET'
const CREW_ENV_VAR = 'BINSIGHT_CREW_SECRET'
const MIN_LENGTH = 16

export const SESSION_COOKIE = 'binsight_session'
// One working shift. Overridable (in ms) so a deployment can shorten it, and so
// the expiry paths can be exercised without waiting half a day.
export const SESSION_TTL_MS = Number(process.env.BINSIGHT_SESSION_TTL_MS) > 0
  ? Number(process.env.BINSIGHT_SESSION_TTL_MS)
  : 12 * 60 * 60 * 1000

export const ROLES = ['supervisor', 'crew']

const signingKey = randomBytes(32)

const configured = (name) => (process.env[name] ?? '').trim()

function checkStrength(name, secret) {
  if (secret.length >= MIN_LENGTH) return
  const message =
    `${name} is only ${secret.length} characters. Use at least ${MIN_LENGTH} — ` +
    'it is the only thing between the internet and this dashboard.'
  if (IS_PRODUCTION) {
    console.error(`\n[session] ${message}\n  Refusing to start with NODE_ENV=production.\n`)
    process.exit(1)
  }
  console.warn(`[session] ${message} (allowed outside production)`)
}

/** Fail-loud startup check, same shape as auth.js's requireUplinkSecret(). */
export function requireDashboardSecret() {
  const secret = configured(ENV_VAR)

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
  checkStrength(ENV_VAR, secret)

  const crew = configured(CREW_ENV_VAR)
  if (crew) {
    // Same value for both would make every crew phone a supervisor: login()
    // can only tell the roles apart by the password.
    if (secretsMatch(crew, secret)) {
      console.error(
        `\n[session] ${CREW_ENV_VAR} must differ from ${ENV_VAR} — refusing to start.\n\n` +
          '  The password is how the server tells a crew login from a supervisor\n' +
          '  login. With the same value, everyone would be a supervisor.\n',
      )
      process.exit(1)
    }
    checkStrength(CREW_ENV_VAR, crew)
  }

  return secret
}

/** Whether a separate crew login is configured (for the startup banner). */
export const crewLoginEnabled = () => configured(CREW_ENV_VAR) !== ''

function secretsMatch(provided, expected) {
  const a = createHash('sha256').update(String(provided), 'utf8').digest()
  const b = createHash('sha256').update(String(expected), 'utf8').digest()
  return timingSafeEqual(a, b)
}

function sign(payload) {
  return createHmac('sha256', signingKey).update(payload).digest('base64url')
}

/**
 * Password check + issue a session token. Returns { token, role }, or null on
 * a wrong password. Both comparisons always run so a supervisor login and a
 * crew login take the same time.
 */
export function login(password) {
  if (typeof password !== 'string' || !password) return null

  const isSupervisor = secretsMatch(password, configured(ENV_VAR))
  const crewSecret = configured(CREW_ENV_VAR)
  const isCrew = secretsMatch(password, crewSecret) && crewSecret !== ''

  const role = isSupervisor ? 'supervisor' : isCrew ? 'crew' : null
  if (!role) return null

  const payload = Buffer.from(
    JSON.stringify({ sid: randomBytes(16).toString('base64url'), role, exp: Date.now() + SESSION_TTL_MS }),
  ).toString('base64url')
  return { token: `${payload}.${sign(payload)}`, role }
}

// Session ids that were logged out before their token expired. Entries carry
// the token's own expiry so the map prunes itself.
const revoked = new Map() // sid -> exp

function pruneRevoked(now = Date.now()) {
  for (const [sid, exp] of revoked) if (exp <= now) revoked.delete(sid)
}

/**
 * Verify a session token from a cookie. Returns { sid, role, exp } for a live
 * session, or null for anything else (missing, forged, expired, logged out).
 */
export function verifySession(token) {
  if (!token || typeof token !== 'string') return null

  const dot = token.lastIndexOf('.')
  if (dot < 1) return null
  const payload = token.slice(0, dot)
  const signature = token.slice(dot + 1)

  const expected = sign(payload)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    const { sid, role, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (typeof sid !== 'string' || !ROLES.includes(role)) return null
    if (typeof exp !== 'number' || Date.now() >= exp) return null
    if (revoked.has(sid)) return null
    return { sid, role, exp }
  } catch {
    return null
  }
}

/**
 * End a session now. Stateless tokens can't be taken back, so the id goes on a
 * deny-list until the token would have expired anyway — which is what makes
 * "log out" mean the same cookie stops working, not just that this browser
 * forgot it.
 */
export function revokeSession(session) {
  pruneRevoked()
  revoked.set(session.sid, session.exp)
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

/** The live session behind a request's Cookie header, or null. */
export const sessionFromCookieHeader = (header) => verifySession(readCookie(header, SESSION_COOKIE))

/** Express middleware: 401 unless the session cookie is present and valid. */
export function requireDashboardAuth(req, res, next) {
  const session = sessionFromCookieHeader(req.headers.cookie)
  if (!session) {
    return res.status(401).json({ error: 'unauthorized — log in to the dashboard first' })
  }
  req.session = session
  next()
}

/** Express middleware (after requireDashboardAuth): 403 unless the role is allowed. */
export const requireRole = (...allowed) => (req, res, next) => {
  if (!allowed.includes(req.session?.role)) {
    return res.status(403).json({ error: 'this needs a supervisor login' })
  }
  next()
}

/**
 * ws's WebSocketServer `verifyClient` hook — rejects before the upgrade completes.
 * A browser always sends Origin on a WebSocket handshake, and unlike a fetch
 * nothing stops a foreign page from opening one, so the origin is checked here
 * on top of the cookie (SameSite=Strict is a second line of defence, not the
 * only one).
 */
export function verifyWsClient(info, callback, isAllowedOrigin = () => true) {
  if (info.origin && !isAllowedOrigin(info.origin, info.req)) {
    return callback(false, 403, 'origin not allowed')
  }
  if (!sessionFromCookieHeader(info.req.headers.cookie)) {
    return callback(false, 401, 'unauthorized')
  }
  callback(true)
}

export { ENV_VAR as DASHBOARD_SECRET_ENV, CREW_ENV_VAR as CREW_SECRET_ENV }
