// Transport-agnostic uplink ingest.
//
// Every sensor reading enters the system through receiveUplink(), no matter
// how it arrived: the HTTP webhook route in server/index.js today, an MQTT
// subscriber against TTN or ChirpStack tomorrow. Validation, normalisation,
// duplicate detection, loss accounting and persistence all live here, so a
// second transport is a thin adapter that parses its own message envelope and
// calls this — not a second copy of these rules that drifts out of sync.
//
// Two envelopes reach it today, both through POST /api/uplink:
//   - Binlet's own flat body ({ deviceId, fillPercentage, ... }, see
//     receiveUplink() below): the simulator, test scripts, and any network
//     server you can configure to post that shape.
//   - A The Things Network (The Things Stack v3) webhook, translated by
//     server/ttn.js. MQTT from TTN carries the same JSON, so an MQTT
//     subscriber would reuse that translation.
//
// Nothing here decodes raw LoRaWAN bytes. A payload formatter on the network
// server (a JS decodeUplink() written against the sensor's actual byte layout)
// has to turn the radio payload into fillPercentage / batteryPercentage first.
// There's no device clock in the TTN envelope either; a deviceTime, if wanted,
// is something the sensor puts in its own payload for the formatter to decode.
//
// Authentication is deliberately not here: it's transport-shaped. HTTP proves
// itself with a shared-secret header (server/auth.js); MQTT would prove itself
// with broker credentials at connect time. Each transport authenticates its
// own way and only calls receiveUplink once it trusts the payload.

import * as store from './store.js'

// Anything older than this is a device with an unset clock (they commonly
// boot at 1970 or 2000); anything much ahead of now is a clock running fast.
// Either way the device's own timestamp is unusable, so we fall back to
// receipt time rather than throwing the reading away over a bad RTC.
const EARLIEST_PLAUSIBLE_TIME = Date.parse('2020-01-01T00:00:00Z')
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000

// Same limit the registry enforces when a bin is provisioned (see store.js), so
// a registered device can always report.
const MAX_DEVICE_ID_LENGTH = store.MAX_DEVICE_ID_LENGTH

function invalid(error) {
  return { status: 'invalid', error }
}

// A number, or a string holding one. Number('') , Number(false) and Number([])
// are all 0, so a loose Number() turned a payload formatter's empty or broken
// field into a confident "0% full", and the bin dropped off the crew's list.
function toNumber(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return NaN
}

/** Percentage fields: absent is fine, present-but-not-a-number is not. */
function percentage(value, name) {
  if (value == null) return { value: null }
  const n = toNumber(value)
  if (!Number.isFinite(n)) return { error: `${name} must be a number` }
  return { value: Math.min(100, Math.max(0, n)) }
}

function coordinate(value, name, limit) {
  if (value == null) return { value: null }
  const n = toNumber(value)
  if (!Number.isFinite(n) || Math.abs(n) > limit) {
    return { error: `${name} must be a number between -${limit} and ${limit}` }
  }
  return { value: n }
}

/**
 * Device-side timestamp. Accepts ms epoch, seconds epoch, or anything
 * Date.parse understands (TTN sends RFC3339 strings). Returns null — with a
 * warning — for a value that's present but implausible.
 */
function deviceTimestamp(value, deviceId, receivedAt) {
  if (value == null) return null

  let ms = typeof value === 'number' ? value : Date.parse(String(value))
  if (!Number.isFinite(ms)) {
    console.warn(`[ingest] ${deviceId}: unparseable deviceTime ${JSON.stringify(value)} — using receipt time`)
    return null
  }

  // Sub-1973 in milliseconds is really a seconds-epoch value (~1.7e9 today).
  if (ms < 1e11) ms *= 1000

  if (ms < EARLIEST_PLAUSIBLE_TIME || ms > receivedAt + MAX_CLOCK_SKEW_MS) {
    console.warn(
      `[ingest] ${deviceId}: deviceTime ${new Date(ms).toISOString()} is outside the plausible ` +
        'range (unset or drifting RTC) — filing under receipt time instead',
    )
    return null
  }

  return Math.round(ms)
}

function frameCounter(value) {
  if (value == null) return { value: null }
  const n = toNumber(value)
  if (!Number.isInteger(n) || n < 0) return { error: 'fCnt must be a non-negative integer' }
  return { value: n }
}

/**
 * Validate, normalise and persist one uplink.
 *
 * Payload: { deviceId, fillPercentage?, batteryPercentage?, lat?, lng?,
 *            fCnt?, deviceTime? }
 *
 * Returns { status, ... } where status is one of 'invalid', 'unknown-device',
 * 'duplicate' or 'accepted'. The reading is durable on disk before this
 * returns 'accepted' — callers can broadcast without racing the write.
 */
export function receiveUplink(payload = {}, { source = 'http' } = {}) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return invalid('body must be a JSON object')
  }

  // Text, or a number for sensors that report a numeric serial; an object or
  // array would otherwise be stringified into "[object Object]".
  if (payload.deviceId != null && typeof payload.deviceId !== 'string' && typeof payload.deviceId !== 'number') {
    return invalid('deviceId must be text')
  }
  const deviceId = String(payload.deviceId ?? '').trim()
  if (!deviceId) return invalid('deviceId is required')
  if (deviceId.length > MAX_DEVICE_ID_LENGTH) {
    return invalid(`deviceId must be ${MAX_DEVICE_ID_LENGTH} characters or fewer`)
  }
  // No registered bin can have one (see store.js), and it would end up in the
  // server log verbatim, where a newline forges extra lines.
  if (/[\u0000-\u001f\u007f]/.test(deviceId)) return invalid('deviceId contains control characters')

  const fill = percentage(payload.fillPercentage, 'fillPercentage')
  if (fill.error) return invalid(fill.error)

  const battery = percentage(payload.batteryPercentage, 'batteryPercentage')
  if (battery.error) return invalid(battery.error)

  const lat = coordinate(payload.lat, 'lat', 90)
  if (lat.error) return invalid(lat.error)

  const lng = coordinate(payload.lng, 'lng', 180)
  if (lng.error) return invalid(lng.error)

  const fCnt = frameCounter(payload.fCnt)
  if (fCnt.error) return invalid(fCnt.error)

  if (fill.value == null && battery.value == null) {
    return invalid('uplink carried no readings — expected fillPercentage and/or batteryPercentage')
  }

  const receivedAt = Date.now()
  const result = store.ingestUplink({
    deviceId,
    fillPercentage: fill.value,
    batteryPercentage: battery.value,
    lat: lat.value,
    lng: lng.value,
    fCnt: fCnt.value,
    deviceTime: deviceTimestamp(payload.deviceTime, deviceId, receivedAt),
    receivedAt,
  })

  logResult(deviceId, source, result)
  return result
}

function logResult(deviceId, source, result) {
  const tag = `[uplink:${source}] ${deviceId}`

  if (result.status === 'unknown-device') {
    console.warn(`${tag} rejected — device is not provisioned`)
    return
  }

  if (result.status === 'duplicate') {
    console.log(`${tag} fCnt=${result.fCnt} duplicate — already stored, ignored`)
    return
  }

  if (result.rejoined) {
    console.warn(
      `${tag} frame counter restarted at ${result.bin.lastFCnt} — device rejoined the network ` +
        '(battery swap or reset), starting a new session',
    )
  }

  // Frame counters are the only loss signal a LoRaWAN uplink gives us: Class A
  // devices transmit unacknowledged, so a reading that never arrives leaves no
  // trace except the hole it makes in the sequence. 41 -> 45 means three
  // readings are gone for good.
  if (result.gap > 0) {
    console.warn(
      `${tag} frame counter jumped to ${result.bin.lastFCnt} — ` +
        `${result.gap} uplink${result.gap === 1 ? '' : 's'} lost in transit`,
    )
  }

  if (result.stale) {
    console.warn(`${tag} out-of-order uplink stored in history, live state left alone`)
    return
  }

  const fill = result.bin.fillPercentage
  const battery = result.bin.batteryPercentage
  console.log(
    `${tag} fill ${fill.toFixed(1)}% battery ${battery.toFixed(1)}%` +
      (result.bin.lastFCnt == null ? '' : ` fCnt=${result.bin.lastFCnt}`),
  )
}
