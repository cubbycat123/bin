// Binlet backend — the only source of bin data the app has.
//
// The chain this sits in:
//
//   trashcan sensor --LoRaWAN radio-->  gateway ("router")  -->  Internet
//     --> LoRaWAN network server (The Things Network / ChirpStack / etc.)
//     --> HTTP webhook, decoded payload  -->  POST /api/uplink  (this file)
//     --> persisted to SQLite            -->  server/store.js
//     --> pushed over a WebSocket        -->  every open dashboard tab
//
// Until a gateway exists, POST /api/uplink is also exactly what you hit
// directly — by hand, with a script, or straight from a WiFi-capable dev
// board — to exercise the real path end to end. server/simulate-uplink.js is
// a scriptable stand-in sensor that does precisely that.
//
// Swapping in a real network server later means pointing its HTTP integration
// at this same endpoint with the same shared secret. Nothing in this file, and
// nothing in the frontend, has to change.

import { IS_PRODUCTION } from './env.js' // must be first — later imports read process.env at load time

import express from 'express'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import fs from 'node:fs'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as store from './store.js'
import { receiveUplink } from './ingest.js'
import { isTtnEnvelope, fromTtn } from './ttn.js'
import { requireUplinkAuth, requireUplinkSecret, hasValidUplinkSecret } from './auth.js'
import {
  requireDashboardAuth,
  requireDashboardSecret,
  requireRole,
  crewLoginEnabled,
  passwordLoginEnabled,
  verifyWsClient,
  sessionFromCookieHeader,
  readCookie,
  revokeSession,
  issueSession,
  publicUser,
  login,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from './session.js'
import * as google from './google.js'
import { DB_PATH, db } from './db.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, '..', 'dist')
const PORT = process.env.PORT || 8787
const OFFLINE_SWEEP_MS = 60 * 1000
const SIMULATION_INTERVAL_MS = 60 * 1000
const MAX_SIMULATED_BINS = 100

// Demo bins are for trying the app out. On a real deployment they would sit in
// the same lists as real bins, and a crew could be routed to one, so they're
// off by default in production. BINSIGHT_ENABLE_SIMULATION=true/false
// overrides the default either way.
function parseFlag(raw, fallback) {
  if (raw == null || raw.trim() === '') return fallback
  if (/^(1|true|yes|on)$/i.test(raw.trim())) return true
  if (/^(0|false|no|off)$/i.test(raw.trim())) return false
  console.error(`[server] BINSIGHT_ENABLE_SIMULATION must be true or false (got "${raw}") — refusing to start.`)
  process.exit(1)
}
const SIMULATION_ENABLED = parseFlag(process.env.BINSIGHT_ENABLE_SIMULATION, !IS_PRODUCTION)

// How long to keep sensor readings, in days. Unset keeps them forever. The
// floor is the longest range the history chart offers, so a setting can't
// quietly empty the chart people look at.
const MIN_RETENTION_DAYS = 30
function parseRetention(raw) {
  if (raw == null || raw.trim() === '' || raw.trim() === '0') return 0
  const days = Number(raw)
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > 36500) {
    console.error(
      `[server] BINSIGHT_RETENTION_DAYS must be a whole number of days, at least ${MIN_RETENTION_DAYS} ` +
        `(or 0 to keep everything; got "${raw}") — refusing to start.`,
    )
    process.exit(1)
  }
  return days
}
const RETENTION_DAYS = parseRetention(process.env.BINSIGHT_RETENTION_DAYS)
const DAY_MS = 24 * 60 * 60 * 1000

// Refuses to boot if BINSIGHT_UPLINK_SECRET is missing, if Google sign-in is
// half set up, or if there's no way at all to sign in as a supervisor — see
// server/auth.js, server/google.js and server/session.js.
requireUplinkSecret()
google.requireGoogleConfig()
requireDashboardSecret({ googleSupervisors: google.googleHasSupervisors() })

// How many reverse proxies sit between the internet and this process (0 = none,
// the default). Hosting services put one in front of the app; until the app is
// told, it sees the proxy's address for every visitor (so the per-IP rate
// limits would treat all users as one person) and can't tell the connection was
// HTTPS (so the login cookie wouldn't be marked Secure). Wrong in either
// direction is a problem — too high lets a visitor fake their address — so this
// is an explicit number, never "trust everything".
function parseTrustProxy(raw) {
  if (raw == null || raw.trim() === '') return 0
  const hops = Number(raw)
  if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
    console.error(`[server] BINSIGHT_TRUST_PROXY must be a whole number from 0 to 10 (got "${raw}") — refusing to start.`)
    process.exit(1)
  }
  return hops
}
const TRUST_PROXY_HOPS = parseTrustProxy(process.env.BINSIGHT_TRUST_PROXY)

// Origins allowed to call the API *from a browser*. Doesn't affect
// server-to-server calls — a LoRaWAN network server's webhook never sends an
// Origin header, so CORS never applies to it; this is specifically about
// stopping some other website's JS from making credentialed requests against
// this API using a logged-in operator's browser session (see server/session.js).
// No Origin header at all (curl, a webhook, direct navigation) is always
// allowed through — only cross-origin *browser* fetches carry one.
// The local development addresses are only trusted outside production: on a
// real server there's no reason for a page on someone's own computer to be
// allowed to call the API.
const DEV_ORIGINS = IS_PRODUCTION ? '' : 'http://localhost:5173,http://localhost:8787'
const ALLOWED_ORIGINS = [
  ...(process.env.BINSIGHT_ALLOWED_ORIGINS || DEV_ORIGINS).split(','),
  google.publicOrigin() ?? '',
]
  .map((s) => s.trim())
  .filter(Boolean)

/**
 * Is this browser Origin one we serve? Either it's on the allowlist, or it is
 * this very site: a page served from here talks to the API with its own origin
 * (browsers attach Origin to every POST), so a site on its own domain works
 * without having to list itself. A page on any other site can't forge the Host
 * header it is sent to, so this doesn't let one in.
 */
function isAllowedOrigin(origin, req) {
  if (ALLOWED_ORIGINS.includes(origin)) return true
  const host = (TRUST_PROXY_HOPS > 0 && req.headers['x-forwarded-host']) || req.headers.host
  try {
    return Boolean(host) && new URL(origin).host.toLowerCase() === String(host).split(',')[0].trim().toLowerCase()
  } catch {
    return false
  }
}

const app = express()
app.disable('x-powered-by') // no reason to advertise the framework
if (TRUST_PROXY_HOPS > 0) app.set('trust proxy', TRUST_PROXY_HOPS)

// Browser hardening, sent on every response (the dashboard, the API and the
// static files alike).
//   - frame-ancestors 'none' / X-Frame-Options: nobody can embed the dashboard
//     in a hidden frame and trick an operator into clicking "Remove".
//   - The rest of the CSP pins scripts to this origin, so an injected <script>
//     (there are no known injection points; this is the backstop) can't run or
//     phone home. The map needs its tile/glyph host and blob workers.
//   - HSTS only on HTTPS requests, and only once a proxy is declared, since
//     before that the app can't know the connection was secure.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // React and the map library set inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org",
  "font-src 'self' data:",
  // 'self' covers the same-origin WebSocket; the map fetches vector tiles and glyphs.
  "connect-src 'self' https://tiles.openfreemap.org",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Other sites can't pull this one's responses into their pages (as an
    // image, a script, ...), which closes off side-channel reads of them.
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains')
  // Live bin data and session answers must never be kept by a shared cache
  // (a proxy, or the browser's back/forward cache after logging out).
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store')
  next()
})

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin
    if (!origin || isAllowedOrigin(origin, req)) return callback(null, { origin: true, credentials: true })
    callback(new Error(`origin "${origin}" is not allowed`))
  }),
)
// Every API body is JSON. Refusing anything else that claims to be a body is
// a second line against cross-site forgery (an HTML form or sendBeacon can
// only send form or text bodies, and a real JSON request from another site
// needs a CORS preflight this server won't grant) and turns a webhook
// misconfigured to send text into a clear 415 instead of "deviceId is required".
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const JSON_TYPE = /^\s*application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i
app.use('/api', (req, res, next) => {
  const type = req.headers['content-type']
  // A body-less POST (Log out) arrives with "Content-Length: 0" and no type;
  // that's fine. Refused: a body declared as anything but JSON, or a body
  // with no type at all.
  const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0
  if (WRITES.has(req.method) && (type ? !JSON_TYPE.test(type) : hasBody)) {
    return res.status(415).json({ error: 'send the body as JSON (Content-Type: application/json)' })
  }
  next()
})
// Uplinks are a few hundred bytes; a cap keeps an open webhook endpoint from
// being handed a 10 MB body to parse.
app.use(express.json({ limit: '64kb' }))

// Rate limits are per client IP. Two rules keep them from becoming a weapon
// against the people they protect:
//   - Sensors are exempt from the general API limit, and their own limit only
//     counts requests that already proved they hold the shared secret. A flood
//     of junk from the same address (or, behind a proxy that hasn't been
//     declared, from anyone) can't use up a real sensor's allowance.
//   - Junk is limited separately, and only for requests that *fail* the secret.
const isUplinkRequest = (req) => req.originalUrl.split('?')[0] === '/api/uplink'
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: isUplinkRequest,
})
// Wrong/missing secret: a handful a minute is a typo or a misconfigured
// webhook; more is someone guessing. Requests with the right secret skip this
// entirely (not counted, not blocked).
const uplinkJunkLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: hasValidUplinkSecret,
})
// Authenticated sensors / network server. A real sensor posts about once per
// 30 minutes (see README), but a network server delivers the whole fleet from
// one address — 1,000 sensors is ~33 posts a minute — so this is a runaway
// bound, not a pacing limit.
const uplinkLimiter = rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false })
app.use('/api', apiLimiter)

const httpServer = createServer(app)
// A request has this long to arrive in full (Node's defaults are 60 s for the
// headers and 5 minutes overall). Every real request here is small, and a
// client that trickles one in byte by byte is only holding a connection open.
httpServer.headersTimeout = 20 * 1000
httpServer.requestTimeout = 30 * 1000

// Live connections one session may hold open at once: plenty of tabs, but a
// script looping on "connect" with a stolen cookie can't pile up thousands of
// sockets, each sent every update.
const MAX_SOCKETS_PER_SESSION = 20

// verifyClient runs before the WebSocket handshake completes, so an
// unauthenticated caller never gets a socket at all — not "connected then
// immediately closed", genuinely rejected at the HTTP-upgrade layer, same
// as any other dashboard route. It also checks the Origin header (see
// verifyWsClient). maxPayload: the dashboard never sends anything over this
// socket, so there's no reason to buffer more than a stray ping's worth.
const wss = new WebSocketServer({
  server: httpServer,
  path: '/ws',
  maxPayload: 1024,
  verifyClient: (info, callback) =>
    verifyWsClient(
      info,
      (ok, code, message) => {
        if (!ok) return callback(false, code, message)
        const session = sessionFromCookieHeader(info.req.headers.cookie)
        let open = 0
        for (const client of wss.clients) if (client.session?.sid === session?.sid) open++
        if (open >= MAX_SOCKETS_PER_SESSION) return callback(false, 429, 'too many open connections')
        callback(true)
      },
      isAllowedOrigin,
    ),
})

// --- WebSocket push ---------------------------------------------------
//
// Two message shapes:
//
//   { type: 'bins', bins }        full snapshot — sent once, on connect
//   { type: 'bin', bin }          one bin changed
//   { type: 'bin-removed', id }   one bin de-provisioned
//
// Deltas rather than snapshots because a snapshot is O(fleet) work on every
// single reading: with a few hundred bins, one uplink meant re-serialising the
// entire fleet for every open tab. A delta is one bin, and the client merges
// it into the cache it already has (see src/sensorApi.js).

function broadcast(message) {
  const payload = JSON.stringify(message)
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(payload)
  }
}

const broadcastBin = (bin) => broadcast({ type: 'bin', bin })

// Close code the dashboard treats as "your session ended" (4000-4999 is the
// range reserved for applications).
const WS_SESSION_ENDED = 4401
const HEARTBEAT_MS = 30 * 1000
const MAX_TIMER_MS = 2 ** 31 - 1 // setTimeout overflows (and fires at once) past this

wss.on('connection', (socket, req) => {
  // The handshake already checked the cookie; read the session again so the
  // socket can be tied to it. A socket outliving its session is the gap this
  // closes: authentication used to happen once, at connect, and a tab left open
  // kept receiving live data long after the 12 h login expired or the user
  // logged out.
  const session = sessionFromCookieHeader(req.headers.cookie)
  if (!session) return socket.close(WS_SESSION_ENDED, 'session ended')
  socket.session = session
  const expiry = setTimeout(
    () => socket.close(WS_SESSION_ENDED, 'session expired'),
    Math.min(Math.max(session.exp - Date.now(), 0), MAX_TIMER_MS),
  )
  socket.on('close', () => clearTimeout(expiry))

  // Heartbeat bookkeeping, see the interval below.
  socket.isAlive = true
  socket.on('pong', () => {
    socket.isAlive = true
  })
  socket.on('error', () => socket.terminate())

  socket.send(JSON.stringify({ type: 'bins', bins: store.getBins() }))
})

// Phones that walk out of coverage or lock their screen often vanish without a
// goodbye; the server would keep "sending" to them forever. Ping everyone each
// interval and drop whoever didn't answer the last one.
setInterval(() => {
  for (const client of wss.clients) {
    if (!client.isAlive) {
      client.terminate()
      continue
    }
    client.isAlive = false
    client.ping()
  }
}, HEARTBEAT_MS).unref()

function closeSocketsForSession(sid) {
  for (const client of wss.clients) {
    if (client.session?.sid === sid) client.close(WS_SESSION_ENDED, 'logged out')
  }
}

// --- signing in ------------------------------------------------------------
// See server/session.js (sessions, shared passwords) and server/google.js
// (Google sign-in). Deliberately not behind requireDashboardAuth.

/** Who and what, for the server log: an email for Google, the role otherwise.
 * JSON-quoted so a crafted name can't forge extra log lines. */
const who = (session) => (session?.email ? JSON.stringify(session.email) : `a ${session?.role ?? 'unknown'} password session`)
const clientIp = (req) => req.ip ?? req.socket.remoteAddress

function setSessionCookie(req, res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    // Secure whenever this request arrived over HTTPS. Behind a TLS-terminating
    // proxy that is only true once BINSIGHT_TRUST_PROXY says a proxy is there
    // (otherwise Express sees the proxy's plain-HTTP hop) — see the deploy
    // checklist in the README.
    secure: req.secure,
    maxAge: SESSION_TTL_MS,
    path: '/',
  })
}

/** Signing in again from the same browser retires the session it had, so a
 * copy of the old cookie (a shared phone, a synced profile) stops working. */
function retireOldSession(req) {
  const previous = sessionFromCookieHeader(req.headers.cookie)
  if (!previous) return
  revokeSession(previous)
  closeSocketsForSession(previous.sid)
}

/** Which sign-in methods the login screen should offer. */
app.get('/api/auth/methods', (req, res) => {
  res.json({ google: google.googleEnabled(), password: passwordLoginEnabled() })
})

// Only *failed* attempts count: the limit exists to stop password guessing, and
// counting good logins as well locked out a team that all signed in again after
// a server restart (ten logins from one office address in 15 minutes was
// enough). The wrong guess that trips it gets a 429 the login screen words
// differently from "wrong password".
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'too many login attempts — wait a few minutes and try again' },
})
// A wrong password is answered a little late, so even the ten tries the limit
// allows can't be fired off in parallel.
const FAILED_LOGIN_DELAY_MS = 300
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

app.post('/api/login', loginLimiter, async (req, res) => {
  if (!passwordLoginEnabled()) {
    return res.status(404).json({ error: 'password sign-in is turned off on this server — use Google' })
  }
  const result = login(req.body?.password)
  if (!result) {
    console.warn(`[auth] wrong password from ${clientIp(req)}`)
    await pause(FAILED_LOGIN_DELAY_MS + Math.random() * 200)
    return res.status(401).json({ error: 'wrong password' })
  }

  retireOldSession(req)
  setSessionCookie(req, res, result.token)
  console.log(`[auth] ${result.role} signed in with the ${result.role} password from ${clientIp(req)}`)
  res.json({ status: 'ok', role: result.role, user: null, simulation: SIMULATION_ENABLED })
})

// --- Google sign-in (server/google.js has the details) ----------------------

const OAUTH_COOKIE = 'binlet_oauth'
// Only sent back to the callback: no other request needs it.
const oauthCookieOptions = (req) => ({
  httpOnly: true,
  // Lax, not Strict: the callback is a navigation *from Google's site*, and a
  // Strict cookie wouldn't come along on it.
  sameSite: 'lax',
  secure: req.secure,
  path: google.CALLBACK_PATH,
})

/**
 * Where to go after signing in: a page of this app, given as a path. Anything
 * else (another site, "//evil.example", "/\evil.example", an API route) falls
 * back to the dashboard, so the sign-in can't be used to bounce people to a
 * look-alike page ("open redirect").
 */
function safeReturnPath(raw) {
  if (typeof raw !== 'string' || raw.length > 512 || !raw.startsWith('/')) return '/'
  if (raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return '/'
  try {
    const url = new URL(raw, 'http://app.invalid')
    if (url.origin !== 'http://app.invalid' || url.pathname.startsWith('/api') || url.pathname === '/ws') return '/'
    url.searchParams.delete('auth_error')
    return url.pathname + url.search
  } catch {
    return '/'
  }
}

/** Back to the app with the reason a sign-in didn't happen, for the login screen to word. */
function signInFailed(res, returnTo, code) {
  const url = new URL(safeReturnPath(returnTo), 'http://app.invalid')
  url.searchParams.set('auth_error', code)
  res.redirect(303, url.pathname + url.search)
}

// Each Google sign-in is two requests (leaving, coming back). Per address, and
// a whole depot shares one address, so this fits a shift of fifty signing in
// at once, but a script can't hammer Google (or us) through this server.
const googleLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  // A person's browser lands here, not a script: answer with the login screen
  // and a reason, not a page of JSON.
  handler: (req, res) => signInFailed(res, req.query.returnTo, 'rate-limited'),
})

app.get('/api/auth/google', googleLimiter, (req, res) => {
  if (!google.googleEnabled()) return signInFailed(res, req.query.returnTo, 'unavailable')
  const signIn = google.newSignIn(safeReturnPath(req.query.returnTo))
  res.cookie(OAUTH_COOKIE, google.seal(signIn), { ...oauthCookieOptions(req), maxAge: google.SIGN_IN_WINDOW_MS })
  res.redirect(302, google.authorizeUrl(req, signIn))
})

app.get(google.CALLBACK_PATH, googleLimiter, async (req, res) => {
  const signIn = google.unseal(readCookie(req.headers.cookie, OAUTH_COOKIE))
  res.clearCookie(OAUTH_COOKIE, oauthCookieOptions(req)) // one use only
  const returnTo = signIn?.returnTo ?? '/'

  if (!google.googleEnabled()) return signInFailed(res, returnTo, 'unavailable')
  // The person pressed Cancel on Google's page (or Google refused).
  if (req.query.error) return signInFailed(res, returnTo, req.query.error === 'access_denied' ? 'cancelled' : 'failed')
  // No cookie: took longer than the window, the server restarted, or this
  // browser never started a sign-in (someone else's link).
  if (!signIn || typeof signIn.exp !== 'number' || signIn.exp < Date.now()) return signInFailed(res, returnTo, 'expired')
  // The state ties Google's answer to the sign-in this browser started, so an
  // attacker can't slip their own account's code into someone's browser.
  if (!google.sameSecret(req.query.state, signIn.state) || typeof req.query.code !== 'string') {
    console.warn(`[auth] Google sign-in from ${clientIp(req)} refused: state did not match`)
    return signInFailed(res, returnTo, 'expired')
  }

  let claims
  try {
    claims = await google.finishSignIn(req, { code: req.query.code, signIn })
  } catch (err) {
    // Either way the person gets the login screen and a reason, not an error page.
    if (err.name === 'GoogleError') console.warn(`[auth] Google sign-in from ${clientIp(req)} failed: ${err.message}`)
    else console.error('[auth] Google sign-in crashed:', err)
    return signInFailed(res, returnTo, err.code === 'unverified' ? 'unverified' : 'failed')
  }

  const role = google.roleFor(claims)
  if (!role) {
    console.warn(`[auth] ${JSON.stringify(claims.email)} is not on the Google allowlist — refused`)
    return signInFailed(res, returnTo, 'not-allowed')
  }

  retireOldSession(req)
  const session = issueSession(role, { email: claims.email, name: claims.name || claims.given_name || null })
  setSessionCookie(req, res, session.token)
  console.log(`[auth] ${JSON.stringify(claims.email)} signed in with Google as ${role} from ${clientIp(req)}`)
  // 303: the page that loads next is a plain GET of the app. (Its own
  // requests then carry the new SameSite=Strict cookie: they come from this
  // site's page, even though the navigation chain started at Google.)
  res.redirect(303, returnTo)
})

// Logging out ends the session on the server, not just in this browser: the
// token goes on a deny-list (so a copy of the cookie stops working) and any
// open live connection belonging to it is closed.
app.post('/api/logout', (req, res) => {
  const session = sessionFromCookieHeader(req.headers.cookie)
  if (session) {
    revokeSession(session)
    closeSocketsForSession(session.sid)
    console.log(`[auth] ${who(session)} logged out`)
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' })
  res.json({ status: 'ok' })
})

// "Is my session still good, and what may it do?" — a cheap probe for the
// frontend. A dropped WebSocket can't say whether the server is down or the
// session ended (the browser hides why an upgrade was refused), but a plain
// fetch can see a 401. Sessions die on every server restart (the signing key
// is regenerated), so without this the dashboard would sit "offline" until
// someone refreshed. The role comes back here because the cookie is httpOnly:
// the page can't read it, and needs it to decide which screens to offer.
app.get('/api/session', requireDashboardAuth, (req, res) => {
  res.json({ status: 'ok', role: req.session.role, user: publicUser(req.session), simulation: SIMULATION_ENABLED })
})

// --- REST API ---------------------------------------------------------
//
// Everything below reads or changes live bin data, so all of it sits behind
// requireDashboardAuth — including the GETs. Leaving reads open would make
// the WebSocket auth above pointless: anyone blocked from /ws could just
// poll GET /api/bins instead and get the same live data.

app.get('/api/bins', requireDashboardAuth, (req, res) => {
  res.json(store.getBins())
})

// Shown as-is on the dashboard and on crew phones: a crew can tap a bin that a
// supervisor removed a moment earlier, and "unknown bin id" told them nothing.
const NO_SUCH_BIN = 'This bin is no longer registered. A supervisor may have removed it.'

// Demo bins use the same registry, reading history and WebSocket updates as
// hardware bins. A dedicated database flag keeps the timer from ever
// changing a real sensor's readings.
app.post('/api/simulations', requireDashboardAuth, requireRole('supervisor'), (req, res, next) => {
  if (!SIMULATION_ENABLED) {
    return res.status(403).json({ error: 'Demo bins are turned off on this server (BINSIGHT_ENABLE_SIMULATION).' })
  }
  const count = Number(req.body?.count)
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return res.status(400).json({ error: 'Choose between 1 and 50 simulated bins.' })
  }
  const demos = store.getBins().filter((bin) => bin.simulated)
  if (demos.length + count > MAX_SIMULATED_BINS) {
    return res.status(400).json({ error: `Maximum ${MAX_SIMULATED_BINS} simulated bins at once.` })
  }
  // Number on from the highest existing demo bin, not from how many there are:
  // after deleting "Demo bin 2" of 3, counting would hand out a second "Demo bin 3".
  const highest = Math.max(0, ...demos.map((bin) => Number(/^Demo bin (\d+)$/.exec(bin.name)?.[1]) || 0))
  try {
    const created = []
    for (let i = 0; i < count; i++) {
      const number = highest + i + 1
      const bin = store.addBin({
        name: `Demo bin ${number}`,
        address: 'Yorkdale area · simulation',
        type: 'Public bin',
        network: 'Simulation',
        lat: 43.725 + ((number * 37) % 17 - 8) * 0.0011,
        lng: -79.452 + ((number * 23) % 17 - 8) * 0.0014,
      }, { simulated: true })
      const firstReading = receiveUplink({
        deviceId: bin.deviceId,
        fillPercentage: 8 + (number * 31) % 88,
        batteryPercentage: 85 + (number * 7) % 16,
      }, { source: 'simulation' })
      created.push(firstReading.bin)
      broadcastBin(firstReading.bin)
    }
    res.status(201).json({ created: created.length, bins: created })
  } catch (err) {
    next(err)
  }
})

// History is its own endpoint rather than a field on every bin: it's the
// largest thing we hold, it grows forever, and exactly one bin's worth is
// ever on screen at a time.
// ?full=1 returns every reading instead of a chart-sized summary (CSV export).
app.get('/api/bins/:id/history', requireDashboardAuth, (req, res) => {
  const history = store.getHistory(req.params.id, { days: req.query.days, full: req.query.full === '1' })
  if (history === null) return res.status(404).json({ error: NO_SUCH_BIN })
  res.json(history)
})

// Device provisioning: register a bin/sensor before it's allowed to report.
// Supervisors only — crew phones can see bins and mark them emptied, but a lost
// phone shouldn't be able to add devices or wipe a bin's history.
app.post('/api/bins', requireDashboardAuth, requireRole('supervisor'), (req, res, next) => {
  try {
    const bin = store.addBin(req.body ?? {})
    broadcastBin(bin)
    console.log(`[action] ${bin.id} (sensor ${JSON.stringify(bin.deviceId)}) registered by ${who(req.session)}`)
    res.status(201).json(bin)
  } catch (err) {
    next(err)
  }
})

app.delete('/api/bins/:id', requireDashboardAuth, requireRole('supervisor'), (req, res) => {
  const removed = store.removeBin(req.params.id)
  if (!removed) return res.status(404).json({ error: NO_SUCH_BIN })
  broadcast({ type: 'bin-removed', id: req.params.id })
  console.log(`[action] ${JSON.stringify(req.params.id)} removed by ${who(req.session)}`)
  res.status(204).end()
})

app.post('/api/bins/:id/collect', requireDashboardAuth, (req, res) => {
  const bin = store.markCollected(req.params.id)
  if (!bin) return res.status(404).json({ error: NO_SUCH_BIN })
  broadcastBin(bin)
  // With Google sign-in this names the person: the log says who emptied what.
  console.log(`[action] ${bin.id} marked emptied by ${who(req.session)}`)
  res.json(bin)
})

// A TTN webhook: same rules, different envelope (server/ttn.js). Anything that
// isn't a usable reading still gets a 2xx, with the reason logged here and in
// the reply. TTN counts other answers as failures and, after enough of them,
// pauses the webhook for every device: one sensor that isn't registered yet,
// or one formatter bug, must not stop the whole fleet's readings arriving.
function receiveTtnUplink(req, res) {
  const translated = fromTtn(req.body, store.hasDevice)
  const ignore = (reason) => {
    // Quoted: the ID comes straight from the request, and a newline in it would
    // otherwise write a fake line into the log.
    console.warn(`[uplink:ttn] ${translated.deviceId != null ? JSON.stringify(translated.deviceId) : 'unknown device'} ignored — ${reason}`)
    res.status(202).json({ status: 'ignored', reason })
  }
  if (translated.ignore) return ignore(translated.ignore)

  const result = receiveUplink(translated.payload, { source: 'ttn' })
  if (result.status === 'invalid') return ignore(result.error)
  if (result.status === 'unknown-device') {
    return ignore(`no bin is registered with sensor ID "${translated.deviceId}" — add the bin first`)
  }
  if (result.status === 'accepted') broadcastBin(result.bin)
  res.json({ status: result.status })
}

// The endpoint every sensor reading ultimately lands on, whether it comes from
// a real LoRaWAN network server's webhook or a manual test uplink.
// Body: { deviceId, fillPercentage?, batteryPercentage?, lat?, lng?, fCnt?, deviceTime? }
// or a The Things Network webhook envelope (detected by its end_device_ids).
app.post('/api/uplink', uplinkJunkLimiter, requireUplinkAuth, uplinkLimiter, (req, res) => {
  if (isTtnEnvelope(req.body)) return receiveTtnUplink(req, res)

  const result = receiveUplink(req.body ?? {}, { source: 'http' })

  switch (result.status) {
    case 'invalid':
      return res.status(400).json({ error: result.error })

    case 'unknown-device':
      return res.status(404).json({
        error: `unknown deviceId "${req.body?.deviceId}" — register it first with POST /api/bins`,
      })

    // 200, not 409: a duplicate means we already have this reading, so the
    // caller's job is done. Anything but a 2xx and the network server keeps
    // retrying the webhook it's already delivered.
    case 'duplicate':
      return res.json({ status: 'duplicate', bin: result.bin })

    default:
      // The reading is already on disk — receiveUplink() doesn't return until
      // the SQLite transaction commits — so a crash here loses a notification,
      // not data. Reconnecting clients get the truth in their snapshot.
      broadcastBin(result.bin)
      return res.json({
        status: 'accepted',
        stale: result.stale,
        gap: result.gap,
        rejoined: result.rejoined,
        bin: result.bin,
      })
  }
})

// --- static dashboard -------------------------------------------------
// Serving dist/ lets this one process be the whole deployment. In development
// vite serves the app on :5173 and proxies /api and /ws here instead.

// Built scripts and styles carry a hash of their contents in the name, so a
// browser can keep them for good (a crew phone on mobile data doesn't fetch
// them again each morning). index.html has no hash and is checked every time,
// which is how a new build gets picked up.
app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), { immutable: true, maxAge: '1y' }))
app.use(express.static(DIST_DIR))
app.use((req, res) => {
  // An API address that doesn't exist answers in the API's own language, not
  // with Express's HTML "Cannot GET" page.
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return res.status(404).json({ error: `no such API route: ${req.method} ${req.path}` })
  }
  // A file that isn't there (an old build's script, still asked for by a tab
  // left open across an update) is a 404. Answering with the app's page made
  // the browser try to run HTML as a script, which failed with an error that
  // said nothing about what was wrong.
  if (path.extname(req.path)) return res.status(404).type('text/plain').send('Not found')

  const indexHtml = path.join(DIST_DIR, 'index.html')
  if (!fs.existsSync(indexHtml)) {
    return res
      .status(503)
      .type('text/plain')
      .send(
        'No built dashboard found in dist/.\n\n' +
          'Run `npm run build` to build it, or use `npm run dev` and open\n' +
          'http://localhost:5173 — vite serves the app and proxies the API here.\n',
      )
  }
  res.sendFile(indexHtml)
})

// eslint-disable-next-line no-unused-vars -- Express tells error handlers apart by their four arguments
app.use((err, req, res, next) => {
  if (err.name === 'StoreError') return res.status(err.status).json({ error: err.message })
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' })
  // An oversized body used to land in the catch-all below: a 500, and a stack
  // trace in the log for every junk request.
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'request body too large' })
  if (err.message?.startsWith('origin ')) return res.status(403).json({ error: err.message })
  // Other malformed requests the body parser caught (a charset it can't read,
  // a body shorter than its Content-Length): the client's mistake, said so.
  if (err.expose && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message })
  console.error('[server] unhandled error:', err)
  // Nothing about the error goes back to the client: stack traces and driver
  // messages are for the log.
  res.status(500).json({ error: 'internal error' })
})

// Background jobs. An exception thrown inside a timer isn't caught by Express —
// it would take the whole server down (and every crew's live feed with it) over
// one bad tick. Log it and let the next tick try again.
function every(ms, name, job) {
  return setInterval(() => {
    try {
      job()
    } catch (err) {
      console.error(`[server] ${name} failed, will retry next tick:`, err)
    }
  }, ms)
}

every(OFFLINE_SWEEP_MS, 'offline sweep', () => {
  for (const bin of store.sweepOffline()) broadcastBin(bin)
})

if (RETENTION_DAYS > 0) {
  const prune = () => {
    const removed = store.pruneReadings(Date.now() - RETENTION_DAYS * DAY_MS)
    if (removed > 0) console.log(`[server] retention: deleted ${removed} readings older than ${RETENTION_DAYS} days`)
  }
  every(DAY_MS, 'retention', prune)
  setImmediate(() => {
    try {
      prune()
    } catch (err) {
      console.error('[server] retention failed, will retry tomorrow:', err)
    }
  })
}

if (SIMULATION_ENABLED) {
  every(SIMULATION_INTERVAL_MS, 'demo-bin tick', () => {
    for (const bin of store.getBins()) {
      if (!bin.simulated) continue
      const fill = bin.fillPercentage >= 98
        ? 4 + Math.random() * 8
        : Math.min(100, bin.fillPercentage + 1.5 + Math.random() * 2.5)
      const result = receiveUplink({
        deviceId: bin.deviceId,
        fillPercentage: Number(fill.toFixed(1)),
        batteryPercentage: Math.max(1, Number((bin.batteryPercentage - 0.01).toFixed(1))),
      }, { source: 'simulation' })
      if (result.status === 'accepted') broadcastBin(result.bin)
    }
  })
}

// Last-resort logging for anything that slips past the handlers above. A
// rejected promise nobody awaited is logged and survives; a truly uncaught
// exception leaves the process in an unknown state, so it's logged and the
// process exits for the supervisor (systemd, Docker, the host) to restart.
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandled promise rejection:', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[server] uncaught exception, exiting:', err)
  process.exit(1)
})

// Clean shutdown on Ctrl+C or a host's stop signal: stop taking connections,
// tell open dashboards (they reconnect when the server is back), and close the
// database so the last writes are checkpointed rather than left in the WAL.
let shuttingDown = false
function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[server] ${signal} received, shutting down`)
  for (const client of wss.clients) client.close(1001, 'server shutting down')
  httpServer.close()
  try {
    db.close()
  } catch {
    // already closed
  }
  setTimeout(() => process.exit(0), 500).unref()
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

httpServer.listen(PORT, () => {
  const count = store.getBins().length
  console.log(`Binlet backend on http://localhost:${PORT}`)
  console.log(`  database   ${DB_PATH}`)
  console.log(`  registered ${count} device${count === 1 ? '' : 's'}`)
  const passwords = passwordLoginEnabled()
    ? `passwords for ${[process.env.BINSIGHT_DASHBOARD_SECRET?.trim() && 'supervisor', crewLoginEnabled() && 'crew'].filter(Boolean).join(' + ')}`
    : null
  const googleNote = google.googleEnabled() ? `Google (${google.redirectUriNote()})` : null
  console.log(`  sign-in    ${[googleNote, passwords].filter(Boolean).join(', ')}`)
  console.log(`  demo bins  ${SIMULATION_ENABLED ? 'allowed' : 'off'} (BINSIGHT_ENABLE_SIMULATION)`)
  console.log(`  readings   ${RETENTION_DAYS > 0 ? `kept ${RETENTION_DAYS} days` : 'kept forever'} (BINSIGHT_RETENTION_DAYS)`)
  if (IS_PRODUCTION && TRUST_PROXY_HOPS === 0) {
    console.warn(
      '  [server] NODE_ENV=production but BINSIGHT_TRUST_PROXY is not set, so this assumes nothing\n' +
        '           sits in front of it. Behind a hosting proxy (most hosts) set it to 1: otherwise\n' +
        '           every visitor looks like one address to the rate limits, and the login cookie\n' +
        '           is not marked Secure. Directly exposed? Ignore this.',
    )
  }
  if (count === 0) {
    console.log('  no devices yet — register one with POST /api/bins (see README)')
  }
})
