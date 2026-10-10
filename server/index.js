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

import './env.js' // must be first — later imports read process.env at load time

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
import { requireUplinkAuth, requireUplinkSecret } from './auth.js'
import {
  requireDashboardAuth,
  requireDashboardSecret,
  verifyWsClient,
  login,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from './session.js'
import { DB_PATH } from './db.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, '..', 'dist')
const PORT = process.env.PORT || 8787
const OFFLINE_SWEEP_MS = 60 * 1000
const SIMULATION_INTERVAL_MS = 60 * 1000
const MAX_SIMULATED_BINS = 100

// Refuses to boot if BINSIGHT_UPLINK_SECRET or BINSIGHT_DASHBOARD_SECRET is
// missing — see server/auth.js and server/session.js.
requireUplinkSecret()
requireDashboardSecret()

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

const app = express()
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true)
      callback(new Error(`origin "${origin}" is not allowed`))
    },
    credentials: true,
  }),
)
// Uplinks are a few hundred bytes; a cap keeps an open webhook endpoint from
// being handed a 10 MB body to parse.
app.use(express.json({ limit: '64kb' }))

// General API limit, plus a tighter one on /api/uplink below. A real sensor
// posts once per 30 minutes (see README), so 30/min per IP leaves generous
// headroom for retries and a whole gateway's worth of devices sharing one
// public IP, while still bounding a runaway/malicious client.
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false })
const uplinkLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false })
app.use('/api', apiLimiter)

const httpServer = createServer(app)
// verifyClient runs before the WebSocket handshake completes, so an
// unauthenticated caller never gets a socket at all — not "connected then
// immediately closed", genuinely rejected at the HTTP-upgrade layer, same
// as any other dashboard route.
const wss = new WebSocketServer({ server: httpServer, path: '/ws', verifyClient: verifyWsClient })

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

wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'bins', bins: store.getBins() }))
})

// --- dashboard login ----------------------------------------------------
// See server/session.js for the design (shared password, signed cookie, no
// user table). Deliberately not behind requireDashboardAuth.

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many login attempts — wait a few minutes and try again' },
})

app.post('/api/login', loginLimiter, (req, res) => {
  const token = login(req.body?.password)
  if (!token) return res.status(401).json({ error: 'wrong password' })

  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    // Only marks the cookie Secure when this request itself arrived over
    // HTTPS. If this ever runs behind a reverse proxy that terminates TLS,
    // `app.set('trust proxy', ...)` needs to be configured (to a specific
    // hop count, not `true` — see the Known gaps note in README) before this
    // reflects reality; deliberately not guessing at that config for an
    // infrastructure topology that doesn't exist yet.
    secure: req.protocol === 'https',
    maxAge: SESSION_TTL_MS,
    path: '/',
  })
  res.json({ status: 'ok' })
})

app.post('/api/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' })
  res.json({ status: 'ok' })
})

// "Is my session still good?" — a cheap probe for the frontend. A dropped
// WebSocket can't say whether the server is down or the session ended (the
// browser hides why an upgrade was refused), but a plain fetch can see a 401.
// Sessions die on every server restart (the signing key is regenerated), so
// without this the dashboard would sit "offline" until someone refreshed.
app.get('/api/session', requireDashboardAuth, (req, res) => {
  res.json({ status: 'ok' })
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

// Demo bins use the same registry, reading history and WebSocket updates as
// hardware bins. A dedicated database flag keeps the timer from ever
// changing a real sensor's readings.
app.post('/api/simulations', requireDashboardAuth, (req, res, next) => {
  const count = Number(req.body?.count)
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return res.status(400).json({ error: 'Choose between 1 and 50 simulated bins.' })
  }
  const existing = store.getBins().filter((bin) => bin.simulated).length
  if (existing + count > MAX_SIMULATED_BINS) {
    return res.status(400).json({ error: `Maximum ${MAX_SIMULATED_BINS} simulated bins at once.` })
  }
  try {
    const created = []
    for (let i = 0; i < count; i++) {
      const number = existing + i + 1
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
app.get('/api/bins/:id/history', requireDashboardAuth, (req, res) => {
  const points = store.getHistory(req.params.id, { days: req.query.days })
  if (points === null) return res.status(404).json({ error: 'unknown bin id' })
  res.json(points)
})

// Device provisioning: register a bin/sensor before it's allowed to report.
app.post('/api/bins', requireDashboardAuth, (req, res, next) => {
  try {
    const bin = store.addBin(req.body ?? {})
    broadcastBin(bin)
    res.status(201).json(bin)
  } catch (err) {
    next(err)
  }
})

app.delete('/api/bins/:id', requireDashboardAuth, (req, res) => {
  const removed = store.removeBin(req.params.id)
  if (removed) broadcast({ type: 'bin-removed', id: req.params.id })
  res.status(204).end()
})

app.post('/api/bins/:id/collect', requireDashboardAuth, (req, res) => {
  const bin = store.markCollected(req.params.id)
  if (!bin) return res.status(404).json({ error: 'unknown bin id' })
  broadcastBin(bin)
  res.json(bin)
})

// The endpoint every sensor reading ultimately lands on, whether it comes from
// a real LoRaWAN network server's webhook or a manual test uplink.
// Body: { deviceId, fillPercentage?, batteryPercentage?, lat?, lng?, fCnt?, deviceTime? }
app.post('/api/uplink', uplinkLimiter, requireUplinkAuth, (req, res) => {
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

app.use(express.static(DIST_DIR))
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return next()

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

setInterval(() => {
  for (const bin of store.sweepOffline()) broadcastBin(bin)
}, OFFLINE_SWEEP_MS)

setInterval(() => {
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
}, SIMULATION_INTERVAL_MS)

httpServer.listen(PORT, () => {
  const count = store.getBins().length
  console.log(`BinSight backend on http://localhost:${PORT}`)
  console.log(`  database   ${DB_PATH}`)
  console.log(`  registered ${count} device${count === 1 ? '' : 's'}`)
  if (count === 0) {
    console.log('  no devices yet — register one with POST /api/bins (see README)')
  }
})
