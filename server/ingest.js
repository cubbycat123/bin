// Transport-agnostic uplink ingest.
//
// Every sensor reading enters the system through receiveUplink(), no matter
// how it arrived: the HTTP webhook route in server/index.js today, an MQTT
// subscriber against TTN or ChirpStack tomorrow. Validation, normalisation,
// duplicate detection, loss accounting and persistence all live here, so a
// second transport is a thin adapter that parses its own message envelope and
// calls this — not a second copy of these rules that drifts out of sync.
//
// IMPORTANT — this is not yet true of the HTTP route in server/index.js:
// POST /api/uplink today expects payload.deviceId etc. directly at the top
// level (see receiveUplink()'s own doc comment below), which is the
// simulator's shape and this repo's own convention, NOT what a real network
// server actually sends. A real The Things Stack v3 webhook — MQTT and HTTP
// both deliver the identical JSON envelope, only the transport differs —
// looks like this instead (verified against thethingsindustries.com/docs,
// Aug 2026):
//
//   {
//     "end_device_ids": { "device_id": "...", "dev_eui": "...", ... },
//     "received_at": "2026-...Z",              // network server receipt time
//     "uplink_message": {
//       "f_cnt": 41,
//       "f_port": 1,
//       "frm_payload": "gkHe",                 // raw bytes, base64 — RAW, not the reading
//       "decoded_payload": { ... },            // only present if a payload
//                                               // formatter is configured; shape
//                                               // is whatever that formatter emits
//       "rx_metadata": [ { "gateway_ids": {...}, "time": "...", "rssi": -35, ... } ],
//       "settings": { "data_rate": {...}, "coding_rate": "4/6", "frequency": "868300000" }
//     }
//   }
//
// So an adapter — for the HTTP webhook or a future MQTT subscriber, same
// translation either way — is roughly:
//
//   const result = receiveUplink({
//     deviceId: msg.end_device_ids.device_id,
//     fCnt: msg.uplink_message.f_cnt,
//     deviceTime: msg.uplink_message.decoded_payload?.deviceTime ?? null,
//     ...msg.uplink_message.decoded_payload,
//   }, { source: 'http' })
//
// Two things that adapter depends on, neither of which exists yet:
//   1. A payload formatter configured on the network server (JS
//      decodeUplink(), written against this sensor's actual byte layout)
//      that turns frm_payload's raw bytes into decoded_payload fields named
//      to match what receiveUplink() expects — fillPercentage,
//      batteryPercentage. Nothing here decodes raw LoRaWAN bytes; the whole
//      pipeline assumes that already happened upstream. There's no
//      device-clock field at the envelope level either (settings has no
//      `time` — that was wrong in an earlier version of this comment; the
//      only timestamps available are received_at and rx_metadata[].time,
//      both receipt-side, not the device's). A device-side deviceTime, if
//      wanted, has to be something the sensor puts in its own payload bytes
//      for the formatter to decode.
//   2. This translation actually wired into a route. Not done tonight —
//      see OVERNIGHT_SUMMARY.md Task 2 for why (no real hardware byte
//      format to write a formatter against yet, so wiring this in now would
//      mean guessing at a decode step that doesn't exist).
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

// Real device serials are a few dozen characters at most (LoRaWAN DevEUIs are
// 16 hex chars). This isn't a format constraint — hardware varies — just a
// backstop against something absurd landing in the bins table via the one
// endpoint that's reachable by anyone who knows the shared secret.
const MAX_DEVICE_ID_LENGTH = 128

function invalid(error) {
  return { status: 'invalid', error }
}

/** Percentage fields: absent is fine, present-but-not-a-number is not. */
function percentage(value, name) {
  if (value == null) return { value: null }
  const n = Number(value)
  if (!Number.isFinite(n)) return { error: `${name} must be a number` }
  return { value: Math.min(100, Math.max(0, n)) }
}

function coordinate(value, name, limit) {
  if (value == null) return { value: null }
  const n = Number(value)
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
  const n = Number(value)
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

  const deviceId = String(payload.deviceId ?? '').trim()
  if (!deviceId) return invalid('deviceId is required')
  if (deviceId.length > MAX_DEVICE_ID_LENGTH) {
    return invalid(`deviceId must be ${MAX_DEVICE_ID_LENGTH} characters or fewer`)
  }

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
