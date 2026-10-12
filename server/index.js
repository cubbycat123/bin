// BinSight backend — the only source of bin data the app has.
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
  verifyWsClient,
  sessionFromCookieHeader,
  revokeSession,
  login,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from './session.js'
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

// Refuses to boot if BINSIGHT_UPLINK_SECRET or BINSIGHT_DASHBOARD_SECRET is
// missing — see server/auth.js and server/session.js.
requireUplinkSecret()
requireDashboardSecret()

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
const ALLOWED_ORIGINS = (process.env.BINSIGHT_ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:8787')
  .split(',')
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
  })
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains')
  next()
})

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin
    if (!origin || isAllowedOrigin(origin, req)) return callback(null, { origin: true, credentials: true })
    callback(new Error(`origin "${origin}" is not allowed`))
  }),
)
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
  verifyClient: (info, callback) => verifyWsClient(info, callback, isAllowedOrigin),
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

// --- dashboard login ----------------------------------------------------
// See server/session.js for the design (shared password, signed cookie, no
// user table). Deliberately not behind requireDashboardAuth.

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

app.post('/api/login', loginLimiter, (req, res) => {
  const result = login(req.body?.password)
  if (!result) return res.status(401).json({ error: 'wrong password' })

  res.cookie(SESSION_COOKIE, result.token, {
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
  res.json({ status: 'ok', role: result.role, simulation: SIMULATION_ENABLED })
})

// Logging out ends the session on the server, not just in this browser: the
// token goes on a deny-list (so a copy of the cookie stops working) and any
// open live connection belonging to it is closed.
app.post('/api/logout', (req, res) => {
  const session = sessionFromCookieHeader(req.headers.cookie)
  if (session) {
    revokeSession(session)
    closeSocketsForSession(session.sid)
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
  res.json({ status: 'ok', role: req.session.role, simulation: SIMULATION_ENABLED })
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
    res.status(201).json(bin)
  } catch (err) {
    next(err)
  }
})

app.delete('/api/bins/:id', requireDashboardAuth, requireRole('supervisor'), (req, res) => {
  const removed = store.removeBin(req.params.id)
  if (!removed) return res.status(404).json({ error: NO_SUCH_BIN })
  broadcast({ type: 'bin-removed', id: req.params.id })
  res.status(204).end()
})

app.post('/api/bins/:id/collect', requireDashboardAuth, (req, res) => {
  const bin = store.markCollected(req.params.id)
  if (!bin) return res.status(404).json({ error: NO_SUCH_BIN })
  broadcastBin(bin)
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
    console.warn(`[uplink:ttn] ${translated.deviceId ?? 'unknown device'} ignored — ${reason}`)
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
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return next()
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

app.use((err, req, res, next) => {
  if (err.name === 'StoreError') return res.status(err.status).json({ error: err.message })
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' })
  if (err.message?.startsWith('origin ')) return res.status(403).json({ error: err.message })
  console.error('[server] unhandled error:', err)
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
  console.log(`BinSight backend on http://localhost:${PORT}`)
  console.log(`  database   ${DB_PATH}`)
  console.log(`  registered ${count} device${count === 1 ? '' : 's'}`)
  console.log(`  logins     supervisor${crewLoginEnabled() ? ' + crew' : ' only (set BINSIGHT_CREW_SECRET to add a crew login)'}`)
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
