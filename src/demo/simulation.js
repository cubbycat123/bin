// The website demo's stand-in for server/: a small fleet whose sensors report
// from inside the visitor's browser. It hands out the same bin shape, history
// shape and status rules (src/status.js) as the real server, so the dashboard
// and the crew worklist run on top of it unchanged. Nothing leaves the page.
//
// Two speeds, on purpose:
//   - the 30 days of history are what a real sensor sends: a reading every
//     30 minutes, filling faster in the day than at night, emptied by a crew
//     now and then (and occasionally not in time);
//   - live, it's sped up, so something visibly happens while someone watches:
//     a busy bin goes from half full to overflowing in a couple of minutes.

import { deriveStatus } from '../status.js'
import { DEPOT } from '../config.js'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const READING_INTERVAL = 30 * MINUTE
const HISTORY_DAYS = 31 // a day past the chart's longest range
export const TICK_MS = 4000
// A full bin nobody empties gets emptied by the simulated crew after this, so
// a demo left open in a tab doesn't end up with every bin red.
const AUTO_EMPTY_AFTER = 90 * 1000
const MAX_SIMULATED_BINS = 100
// Word for word what the server says (server/index.js).
const NO_SUCH_BIN = 'This bin is no longer registered. A supervisor may have removed it.'

const TYPES = ['Public bin', 'Dumpster', 'Roll-off container']
const CAPACITY = { 'Public bin': 120, Dumpster: 1100, 'Roll-off container': 3000 }

// A made-up site: generic names, placed near the configured depot so the route
// view starts somewhere sensible. `busy` is how fast a bin fills (0-1); `fill`
// is where it stands when the demo opens, chosen so every status shows up.
const FLEET = [
  { name: 'Food court east', zone: 'Student centre', busy: 0.95, fill: 91, at: [0.0021, 0.0034] },
  { name: 'Cafeteria patio', zone: 'Student centre', busy: 0.8, fill: 87, at: [0.0012, 0.0047] },
  { name: 'Main entrance', zone: 'Main building', busy: 0.85, fill: 78, at: [0.003, 0.0012] },
  { name: 'Residence A', zone: 'Residences', type: 'Dumpster', busy: 0.6, fill: 71, at: [0.0049, 0.0061] },
  { name: 'Food court west', zone: 'Student centre', busy: 0.9, fill: 63, at: [0.0019, 0.0022] },
  { name: 'Transit stop', zone: 'South gate', busy: 0.7, fill: 55, at: [0.0002, 0.0009] },
  { name: 'Loading dock', zone: 'Service yard', type: 'Roll-off container', busy: 0.3, fill: 46, at: [0.0008, 0.0068] },
  { name: 'Sports field', zone: 'Athletics', busy: 0.45, fill: 41, at: [0.0058, 0.0024] },
  { name: 'East lawn', zone: 'Grounds', busy: 0.4, fill: 36, battery: 14, at: [0.0036, 0.0079] },
  { name: 'Library steps', zone: 'Library', busy: 0.5, fill: 31, at: [0.004, 0.0039] },
  { name: 'Residence B', zone: 'Residences', type: 'Dumpster', busy: 0.5, fill: 24, at: [0.0063, 0.0052] },
  { name: 'North walkway', zone: 'Grounds', busy: 0.35, fill: 17, at: [0.0071, 0.0035] },
  { name: 'Visitor parking', zone: 'Parking', busy: 0.25, fill: 11, at: [-0.0006, 0.0031] },
  // Stopped reporting: shows what an offline sensor looks like.
  { name: 'Parking level 2', zone: 'Parking', busy: 0.2, fill: 58, silentFor: 9 * HOUR, at: [-0.0002, 0.0052] },
]

const byName = (a, b) => a.name.localeCompare(b.name)
const round1 = (n) => Math.round(n * 10) / 10
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

function reading(timestamp, fill, battery, source = 'uplink') {
  return {
    timestamp,
    receivedAt: timestamp,
    deviceTime: null,
    fillPercentage: round1(fill),
    batteryPercentage: round1(battery),
    source,
  }
}

// Bins fill while people are around: most of a day's rubbish arrives between
// 7am and 9pm.
const pace = (ts) => {
  const hour = new Date(ts).getHours()
  return hour >= 7 && hour < 21 ? 1.6 : 0.2
}
const workingHours = (ts) => {
  const hour = new Date(ts).getHours()
  return hour >= 7 && hour < 19
}

/**
 * A month of readings ending at the bin's current one, built backwards so the
 * chart always ends exactly where the live state begins. Walking back in time
 * the fill drops; where it would go below empty, a crew emptied the bin in the
 * half hour before (during the day: at night it just sits near empty), and
 * before that it was nearly full, or now and then overflowing for a while.
 */
function buildHistory(spec, bin, random) {
  const perStep = (12 + spec.busy * 60) / 48 // % per 30 minutes, at average pace
  const points = []
  const start = bin.lastUpdated - HISTORY_DAYS * DAY
  let t = bin.lastUpdated
  let fill = bin.fillPercentage
  let battery = bin.batteryPercentage
  let first = true
  let overflowing = 0

  while (t > start) {
    // Sensors are a bit noisy; the newest reading is the bin's state, exactly.
    const noise = first ? 0 : (random() - 0.5) * 2.4
    points.push(reading(t, clamp(fill + noise, 0, 100), battery))
    first = false
    battery = Math.min(100, battery + 0.0005)
    t -= READING_INTERVAL

    if (overflowing > 0) {
      overflowing--
      continue
    }
    fill -= perStep * pace(t) * (0.6 + random() * 0.8)
    if (fill >= 3) continue
    if (!workingHours(t)) {
      fill = 1 + random() * 2
      continue
    }
    const emptiedAt = t + (5 + random() * 20) * MINUTE
    points.push(reading(emptiedAt, 0, battery, 'collection'))
    if (random() < 0.12) {
      fill = 100
      overflowing = 2 + Math.floor(random() * 8)
    } else {
      fill = 72 + random() * 24
    }
  }
  return points.sort((a, b) => a.timestamp - b.timestamp)
}

/** Field checks matching server/store.js, so the demo's "Add bin" form fails
 * the same way the real one does. */
function coordinate(value, name, limit) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n) || Math.abs(n) > limit) throw new Error(`${name} must be a number between -${limit} and ${limit}`)
  return n
}
function text(value, field, max, fallback) {
  if (value == null || value === '') return fallback
  if (typeof value !== 'string') throw new Error(`${field} must be text`)
  const trimmed = value.trim()
  if (!trimmed) return fallback
  if (trimmed.length > max) throw new Error(`${field} must be ${max} characters or fewer`)
  return trimmed
}

export function createSimulation({ random = Math.random, now = Date.now } = {}) {
  const bins = new Map() // id -> bin as the API returns it, minus status
  const meta = new Map() // id -> { busy, history, reporting, fullSince }
  const listeners = new Set()
  let sequence = 0

  const withStatus = (bin) => ({ ...bin, status: deriveStatus(bin, now()) })
  const emit = (message) => {
    for (const fn of listeners) fn(message)
  }
  const changed = (id) => emit({ type: 'bin', bin: withStatus(bins.get(id)) })

  function create(fields, { busy, reporting = true, history = [], simulated = false, lastFCnt = null }) {
    const id = `bin-${++sequence}`
    const bin = {
      id,
      name: fields.name,
      address: fields.address,
      lat: fields.lat,
      lng: fields.lng,
      type: fields.type,
      capacityLiters: CAPACITY[fields.type],
      deviceId: fields.deviceId || `SN-${id}`,
      network: fields.network ?? 'LoRaWAN',
      simulated,
      fillPercentage: fields.fill ?? 0,
      batteryPercentage: fields.battery ?? 100,
      lastUpdated: fields.lastUpdated ?? now(),
      lastDeviceTime: null,
      lastFCnt,
      isOffline: false,
    }
    bins.set(id, bin)
    meta.set(id, { busy, history, reporting, fullSince: null })
    return bin
  }

  function seed() {
    bins.clear()
    meta.clear()
    sequence = 0
    const t = now()
    FLEET.forEach((spec, i) => {
      const lastUpdated = t - (spec.silentFor ?? Math.floor(random() * 20) * MINUTE)
      const bin = create(
        {
          name: spec.name,
          address: `${spec.zone} · demo site`,
          lat: round4(DEPOT.lat + spec.at[0]),
          lng: round4(DEPOT.lng + spec.at[1]),
          type: spec.type ?? 'Public bin',
          deviceId: `DEMO-${String(i + 1).padStart(4, '0')}`,
          fill: spec.fill,
          battery: spec.battery ?? 62 + Math.floor(random() * 37),
          lastUpdated,
        },
        { busy: spec.busy, reporting: !spec.silentFor },
      )
      const history = buildHistory(spec, bin, random)
      meta.get(bin.id).history = history
      bin.lastFCnt = 2400 + Math.floor(random() * 3000) + history.length
      bin.isOffline = Boolean(spec.silentFor)
    })
  }

  function record(id, fill, source = 'uplink') {
    const bin = bins.get(id)
    const m = meta.get(id)
    const t = now()
    m.history.push(reading(t, fill, bin.batteryPercentage, source))
    bin.fillPercentage = round1(fill)
    if (source === 'uplink') {
      bin.lastUpdated = t
      bin.lastFCnt = (bin.lastFCnt ?? 0) + 1
      bin.isOffline = false
    }
    changed(id)
  }

  function collect(id) {
    const bin = bins.get(id)
    if (!bin) throw new Error(NO_SUCH_BIN)
    const m = meta.get(id)
    // Idempotent like the server: a second tap with no reading in between
    // is the same pickup, not another one.
    if (m.history.at(-1)?.source !== 'collection') {
      m.fullSince = null
      record(id, 0, 'collection')
    }
    return withStatus(bin)
  }

  seed()

  return {
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    snapshot: () => [...bins.values()].map(withStatus).sort(byName),

    /** One step of live readings. About half the sensors report each tick, so
     * updates trickle in rather than landing all at once. */
    tick() {
      const t = now()
      for (const [id, bin] of bins) {
        const m = meta.get(id)
        if (!m.reporting || random() < 0.5) continue
        if (bin.fillPercentage >= 100) {
          m.fullSince ??= t
          if (t - m.fullSince >= AUTO_EMPTY_AFTER) {
            collect(id)
            continue
          }
        }
        bin.batteryPercentage = round1(Math.max(1, bin.batteryPercentage - 0.01))
        const gain = (0.5 + m.busy * 1.6) * (0.6 + random() * 0.8)
        record(id, Math.min(100, bin.fillPercentage + gain))
      }
    },

    history(id, days = 30) {
      const m = meta.get(id)
      if (!m) throw new Error(NO_SUCH_BIN)
      const span = Math.min(Math.max(Number(days) || 30, 1), 3650)
      const since = now() - span * DAY
      const points = m.history.filter((p) => p.timestamp >= since)
      return {
        points,
        readings: points.length,
        collections: points.filter((p) => p.source === 'collection').length,
        complete: true,
      }
    },

    collect,

    add(fields = {}) {
      if (fields.type != null && fields.type !== '' && !TYPES.includes(fields.type)) {
        throw new Error(`type must be one of: ${TYPES.join(', ')}`)
      }
      const deviceId = text(fields.deviceId, 'deviceId', 128, '')
      if (deviceId && [...bins.values()].some((b) => b.deviceId === deviceId)) {
        throw new Error(`device "${deviceId}" is already registered to another bin`)
      }
      const bin = create(
        {
          name: text(fields.name, 'name', 100, 'New bin'),
          address: text(fields.address, 'address', 200, '—'),
          lat: coordinate(fields.lat, 'lat', 90),
          lng: coordinate(fields.lng, 'lng', 180),
          type: TYPES.includes(fields.type) ? fields.type : TYPES[0],
          network: text(fields.network, 'network', 40, 'LoRaWAN'),
          deviceId,
        },
        // A real bin stays at 0% with an empty chart until its sensor speaks;
        // in the demo, its pretend sensor starts reporting straight away.
        { busy: 0.5 },
      )
      changed(bin.id)
      return withStatus(bin)
    },

    /** "Simulate bins", as on the server: numbered demo bins near the depot. */
    simulate(count) {
      if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error('Choose between 1 and 50 simulated bins.')
      const demos = [...bins.values()].filter((b) => b.simulated)
      if (demos.length + count > MAX_SIMULATED_BINS) throw new Error(`Maximum ${MAX_SIMULATED_BINS} simulated bins at once.`)
      const highest = Math.max(0, ...demos.map((b) => Number(/^Demo bin (\d+)$/.exec(b.name)?.[1]) || 0))
      const created = []
      for (let i = 0; i < count; i++) {
        const n = highest + i + 1
        const bin = create(
          {
            name: `Demo bin ${n}`,
            address: 'Simulation',
            lat: round4(DEPOT.lat + 0.0035 + (((n * 37) % 17) - 8) * 0.0005),
            lng: round4(DEPOT.lng + 0.004 + (((n * 23) % 17) - 8) * 0.0007),
            type: 'Public bin',
            network: 'Simulation',
            fill: 8 + ((n * 31) % 88),
            battery: 85 + ((n * 7) % 16),
          },
          { busy: 0.3 + random() * 0.6, simulated: true, lastFCnt: 0 },
        )
        meta.get(bin.id).history.push(reading(bin.lastUpdated, bin.fillPercentage, bin.batteryPercentage))
        changed(bin.id)
        created.push(withStatus(bin))
      }
      return { created: created.length, bins: created }
    },

    remove(id) {
      if (!bins.delete(id)) throw new Error(NO_SUCH_BIN)
      meta.delete(id)
      emit({ type: 'bin-removed', id })
      return null
    },

    /** Back to the fleet the demo opened with. */
    reset() {
      seed()
      emit({ type: 'bins', bins: [...bins.values()].map(withStatus).sort(byName) })
      return null
    },
  }
}

function round4(n) {
  return Math.round(n * 10000) / 10000
}
