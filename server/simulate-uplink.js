// Stand-in *sensor* — not a simulator of the app.
//
// This POSTs to the real /api/uplink endpoint, with the real auth header, the
// real frame counter, and the real payload shape a LoRaWAN network server's
// webhook will deliver. Everything downstream of it — auth, validation,
// dedup, SQLite, the WebSocket push — is production code. Until hardware
// exists, this is the only way to exercise that path end to end.
//
// Usage:
//   node server/simulate-uplink.js SN-2601                 # one reading, now
//   node server/simulate-uplink.js SN-2601 --watch         # realistic cadence
//   node server/simulate-uplink.js SN-2601 --watch --every=5s
//   node server/simulate-uplink.js SN-2601 --watch --every=45m --fcnt=100
//
// The deviceId must already be registered — via the "Add bin" button in the
// app, or:
//   curl -X POST http://localhost:8787/api/bins \
//     -H "Content-Type: application/json" \
//     -d '{"name":"Test bin","deviceId":"SN-2601","lat":43.6525,"lng":-79.3835}'
//
// Needs BINSIGHT_UPLINK_SECRET, same value the server has. It's read from
// .env automatically.

import './env.js'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// Why an hour and not five seconds: a real fill-level sensor is radio-bound,
// not compute-bound. On EU868 a device may occupy its channel for at most 1%
// of the time, and The Things Network's fair-use policy allows roughly 30
// seconds of uplink airtime per device per day — which, at typical SF9-SF12
// spreading factors, works out to about 20-30 uplinks per day. Hourly is
// squarely inside that budget and is what the fleet will actually look like.
// Use --every= to compress time when you're testing by hand.
const DEFAULT_INTERVAL_MS = 1 * HOUR

// Fill rate for this pretend bin, in percent per day. Matches the range real
// street bins show: a downtown lunch-hour bin fills in two days, a quiet
// residential one in a week.
const FILL_RATE_PER_DAY = 18 + Math.random() * 27

// A compressed test run (--every=5s) would otherwise gain ~0.001% per uplink
// and look frozen. Below the realistic cadence, each uplink counts as at least
// this much so the dashboard visibly moves.
const MIN_GAIN_PER_UPLINK = 1.5

const BASE_URL = process.env.BINSIGHT_API ?? 'http://localhost:8787'
const SECRET = process.env.BINSIGHT_UPLINK_SECRET ?? ''

// ------------------------------- arguments --------------------------------

const [deviceId, ...flags] = process.argv.slice(2)
if (!deviceId || deviceId.startsWith('--')) {
  console.error('Usage: node server/simulate-uplink.js <deviceId> [--watch] [--every=1h] [--fcnt=N]')
  process.exit(1)
}

const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=').slice(1).join('=')

/** Accepts plain milliseconds or a 30s / 15m / 2h suffix. */
function parseInterval(raw) {
  if (!raw) return DEFAULT_INTERVAL_MS
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(raw.trim())
  if (!match) {
    console.error(`Bad --every=${raw} — expected e.g. 5s, 15m, 2h, or a plain number of ms.`)
    process.exit(1)
  }
  const scale = { ms: 1, s: 1000, m: MINUTE, h: HOUR }[match[2] ?? 'ms']
  const ms = Number(match[1]) * scale
  if (ms < 250) {
    console.error('Bad --every= — refusing to send faster than every 250ms.')
    process.exit(1)
  }
  return ms
}

const watch = flags.includes('--watch')
const intervalMs = parseInterval(flag('every'))

if (!SECRET) {
  console.error(
    'BINSIGHT_UPLINK_SECRET is not set — the server will reject this with 401.\n' +
      'Copy .env.example to .env and use the same secret the server is running with.',
  )
  process.exit(1)
}

// --------------------------------- state ----------------------------------

let fill = Math.random() * 20
let battery = 92 + Math.random() * 8
let fCnt = 0

const gainPerUplink = Math.max(
  MIN_GAIN_PER_UPLINK,
  FILL_RATE_PER_DAY * (intervalMs / DAY),
)

/**
 * Continue the device's frame counter where it left off.
 *
 * The server ignores any (deviceId, fCnt) pair it has already stored, so a
 * restarted script that began again at 0 would have every uplink silently
 * deduped away. A real network server tracks the counter for exactly this
 * reason; here we just ask the backend what it last saw.
 */
async function resumeFrameCounter() {
  const override = flag('fcnt')
  if (override != null) {
    fCnt = Number(override)
    if (!Number.isInteger(fCnt) || fCnt < 0) {
      console.error(`Bad --fcnt=${override} — expected a non-negative integer.`)
      process.exit(1)
    }
    return
  }

  try {
    const res = await fetch(`${BASE_URL}/api/bins`)
    if (!res.ok) return
    const bin = (await res.json()).find((b) => b.deviceId === deviceId)
    if (!bin) {
      console.warn(`${deviceId} is not registered yet — the first uplink will come back 404.`)
      return
    }
    if (bin.lastFCnt != null) fCnt = bin.lastFCnt + 1
    // Pick up the bin's current fill level so a restart continues the curve
    // instead of resetting it.
    fill = bin.fillPercentage
    battery = bin.batteryPercentage
  } catch {
    console.warn(`Could not reach ${BASE_URL} to resume the frame counter — starting at 0.`)
  }
}

// -------------------------------- sending ---------------------------------

async function sendUplink() {
  fill = Math.min(100, fill + gainPerUplink * (0.45 + Math.random() * 1.1))
  battery = Math.max(0, battery - 0.01)

  const body = {
    deviceId,
    fillPercentage: Number(fill.toFixed(1)),
    batteryPercentage: Number(battery.toFixed(1)),
    fCnt: fCnt++,
    // Real devices stamp the reading when they take it, not when the network
    // gets around to delivering it. The server stores both.
    deviceTime: new Date().toISOString(),
  }

  const stamp = new Date().toLocaleTimeString()
  let res
  try {
    res = await fetch(`${BASE_URL}/api/uplink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Uplink-Secret': SECRET },
      body: JSON.stringify(body),
    })
  } catch (err) {
    console.error(`[${stamp}] could not reach ${BASE_URL} — is the backend running? (${err.message})`)
    return
  }

  if (res.status === 401) {
    console.error(`[${stamp}] 401 unauthorized — BINSIGHT_UPLINK_SECRET doesn't match the server's.`)
    if (!watch) process.exitCode = 1
    return
  }
  if (!res.ok) {
    console.error(`[${stamp}] uplink rejected (${res.status}): ${await res.text()}`)
    if (!watch) process.exitCode = 1
    return
  }

  const result = await res.json().catch(() => ({}))
  const note = result.status === 'duplicate' ? ' (duplicate — ignored by the server)' : ''
  console.log(
    `[${stamp}] ${deviceId} fCnt=${body.fCnt} -> fill ${body.fillPercentage}%, ` +
      `battery ${body.batteryPercentage}%${note}`,
  )

  // Pretend the truck came round.
  if (fill >= 100) fill = Math.random() * 6
}

await resumeFrameCounter()

if (watch) {
  const every =
    intervalMs >= HOUR
      ? `${(intervalMs / HOUR).toFixed(2).replace(/\.?0+$/, '')}h`
      : intervalMs >= MINUTE
        ? `${(intervalMs / MINUTE).toFixed(2).replace(/\.?0+$/, '')}m`
        : `${intervalMs / 1000}s`
  console.log(
    `${deviceId}: one uplink every ${every} (~${(DAY / intervalMs).toFixed(0)}/day), ` +
      `starting at fCnt=${fCnt}. Ctrl+C to stop.`,
  )
}

await sendUplink()
if (watch) setInterval(sendUplink, intervalMs)
