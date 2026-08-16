/* ============================================================================
 * SIMULATED SENSOR DATA LAYER
 * ============================================================================
 *
 *   ██  HARDWARE INTEGRATION POINT — READ THIS BEFORE WIRING REAL SENSORS  ██
 *
 * Everything in this file fakes the telemetry that the real ultrasonic
 * fill-level sensors will eventually push over LoRaWAN / NB-IoT into the
 * cloud backend. The UI only talks to the public interface exported at the
 * bottom of this file, so a hardware integration pass should:
 *
 *   1. Create a new module (e.g. `sensorApi.js`) with the SAME interface:
 *
 *        getBins()            -> Bin[]      // replace with GET  /api/bins
 *        subscribe(callback)  -> unsub fn   // replace with polling, SSE,
 *                                           //   WebSocket, or MQTT-over-WS —
 *                                           //   call `callback(bins)` whenever
 *                                           //   fresh readings arrive
 *        addBin(fields)       -> Bin        // replace with POST /api/bins
 *                                           //   (device provisioning)
 *        removeBin(id)                      // replace with DELETE /api/bins/:id
 *        markCollected(id)                  // real systems usually INFER this
 *                                           //   from a sudden fill-level drop;
 *                                           //   keep as manual override if useful
 *        setPaused(bool)                    // demo-only — delete
 *
 *   2. Swap the import in `src/App.jsx` from './simulator' to the new module.
 *      Nothing else in the UI needs to change.
 *
 * Bin shape the real API should return (same as the simulated one):
 *
 *   {
 *     id, name, address, lat, lng,
 *     type,               // 'Public bin' | 'Dumpster' | 'Roll-off container'
 *     capacityLiters,
 *     deviceId,           // sensor serial, e.g. 'SN-26-1042'
 *     network,            // 'LoRaWAN' | 'NB-IoT'
 *     fillPercentage,     // 0–100, from ultrasonic distance reading
 *     batteryPercentage,  // 0–100
 *     status,             // derived: 'ok' | 'warning' | 'full' | 'offline'
 *     lastUpdated,        // ms epoch of last uplink
 *     history: [{ timestamp, fillPercentage }]
 *   }
 *
 * `status` is derived client-side in deriveStatus() below from thresholds in
 * src/config.js — keep that here or move it server-side, either works.
 *
 * NOTE ON TIME: the live simulation is time-compressed so the demo moves —
 * each tick (~4 s of real time) represents a few hours of waste accumulation,
 * and every tick counts as a fresh sensor uplink. Real sensors report 2–6
 * times per day; the seeded 30-day history below uses that realistic cadence.
 * ==========================================================================*/

import {
  WARNING_THRESHOLD,
  FULL_THRESHOLD,
  OFFLINE_AFTER_MS,
  LOW_BATTERY_THRESHOLD,
} from './config'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const TICK_MS = 4000
const HISTORY_DAYS = 30
const READING_INTERVAL_H = 6 // seeded history: 4 uplinks per day

// ---------------------------------------------------------------------------
// Seed fleet — downtown Toronto, ON. Coordinates are real street locations so
// the map view looks credible. Add/adjust freely.
// ---------------------------------------------------------------------------
const SEED_BINS = [
  { name: 'Nathan Phillips Square', address: '100 Queen St W', lat: 43.6525, lng: -79.3835, type: 'Public bin' },
  { name: 'Union Station Front St', address: '65 Front St W', lat: 43.6453, lng: -79.3806, type: 'Public bin' },
  { name: 'Yonge-Dundas Square', address: '1 Dundas St E', lat: 43.6561, lng: -79.3802, type: 'Public bin' },
  { name: 'St. Lawrence Market', address: '93 Front St E', lat: 43.6487, lng: -79.3716, type: 'Dumpster' },
  { name: 'Harbourfront Centre', address: '235 Queens Quay W', lat: 43.6389, lng: -79.3817, type: 'Public bin' },
  { name: "Queen's Park North", address: '111 Wellesley St W', lat: 43.6641, lng: -79.3903, type: 'Public bin' },
  { name: 'Eaton Centre Loading Dock', address: '220 Yonge St', lat: 43.6544, lng: -79.3807, type: 'Roll-off container' },
  { name: 'Kensington Market', address: '160 Baldwin St', lat: 43.6547, lng: -79.4025, type: 'Dumpster' },
  { name: 'Financial District', address: '200 Bay St', lat: 43.6469, lng: -79.3798, type: 'Roll-off container' },
  { name: 'Trinity Bellwoods Park', address: '790 Queen St W', lat: 43.6466, lng: -79.4139, type: 'Public bin' },
  { name: 'Distillery District', address: '55 Mill St', lat: 43.6503, lng: -79.3596, type: 'Dumpster' },
  { name: 'Bremner Boulevard', address: '290 Bremner Blvd', lat: 43.6426, lng: -79.3871, type: 'Public bin' },
  { name: 'Little Italy Shops', address: '550 College St', lat: 43.6559, lng: -79.4114, type: 'Public bin' },
  { name: 'Sugar Beach', address: '11 Dockside Dr', lat: 43.6439, lng: -79.3676, type: 'Public bin' },
  { name: 'TMU Campus Dock', address: '350 Victoria St', lat: 43.6577, lng: -79.3788, type: 'Dumpster' },
  { name: 'Scotiabank Arena', address: '40 Bay St', lat: 43.6435, lng: -79.3791, type: 'Dumpster' },
]

const CAPACITY_BY_TYPE = {
  'Public bin': 120,
  Dumpster: 1100,
  'Roll-off container': 3000,
}

// --------------------------------- helpers --------------------------------
const rand = (min, max) => min + Math.random() * (max - min)
const randInt = (min, max) => Math.round(rand(min, max))
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const round1 = (v) => Math.round(v * 10) / 10

export function deriveStatus(bin, now = Date.now()) {
  if (bin.isOffline || now - bin.lastUpdated > OFFLINE_AFTER_MS) return 'offline'
  if (bin.fillPercentage > FULL_THRESHOLD) return 'full'
  if (bin.fillPercentage >= WARNING_THRESHOLD) return 'warning'
  return 'ok'
}

/** True if a bin needs a human to do something: collect it, check the
 * sensor, or swap the battery. Single source of truth for "does this count
 * as an alert?" so the sidebar badge can never disagree with the Alerts page. */
export function needsAttention(bin) {
  return bin.status === 'full' || bin.status === 'offline' || bin.batteryPercentage < LOW_BATTERY_THRESHOLD
}

/**
 * Builds a believable sawtooth history: fill climbs at the bin's rate with
 * noise, then drops near zero whenever a (simulated) collection happens.
 */
function generateHistory(fillRatePerDay, days = HISTORY_DAYS) {
  const now = Date.now()
  const points = []
  let fill = rand(3, 35)
  let collectAt = rand(FULL_THRESHOLD, 99)
  for (let t = now - days * DAY; t <= now; t += READING_INTERVAL_H * HOUR) {
    fill += fillRatePerDay * (READING_INTERVAL_H / 24) * rand(0.45, 1.55)
    fill = clamp(fill, 0, 100)
    points.push({ timestamp: t, fillPercentage: round1(fill) })
    if (fill >= collectAt) {
      // collection truck comes within a couple of hours of the full reading
      fill = rand(1.5, 7)
      collectAt = rand(FULL_THRESHOLD, 99)
      points.push({ timestamp: t + rand(1, 3) * HOUR, fillPercentage: round1(fill) })
    }
  }
  return points
}

let nextId = 1
function makeBin(seed, historyDays = HISTORY_DAYS) {
  const fillRatePerDay = rand(18, 45) // %/day — varies by location traffic
  const history = generateHistory(fillRatePerDay, historyDays)
  const last = history[history.length - 1]
  return {
    id: `bin-${nextId++}`,
    name: seed.name,
    address: seed.address,
    lat: seed.lat,
    lng: seed.lng,
    type: seed.type,
    capacityLiters: CAPACITY_BY_TYPE[seed.type] ?? 120,
    deviceId: `SN-26-${randInt(1000, 9899)}`,
    network: Math.random() < 0.75 ? 'LoRaWAN' : 'NB-IoT',
    fillPercentage: last.fillPercentage,
    batteryPercentage: round1(rand(48, 100)),
    lastUpdated: Date.now() - randInt(2, 40) * 60 * 1000,
    isOffline: false,
    history,
    // --- internal simulation state (not part of the real API contract) ---
    _fillRatePerDay: fillRatePerDay,
    _collectAt: rand(FULL_THRESHOLD + 3, 99),
    _pickupInTicks: null,
    _offlineTicks: 0,
    status: 'ok',
  }
}

/** Force a bin to a given fill % so the initial demo state is interesting. */
function setFill(bin, value) {
  bin.fillPercentage = round1(clamp(value, 0, 100))
  bin.history[bin.history.length - 1].fillPercentage = bin.fillPercentage
}

// ------------------------------ the simulator ------------------------------
function createSimulator() {
  // Note: must be `(seed) => makeBin(seed)`, not the bare `makeBin` — Array.map
  // also passes the index as a 2nd argument, which would land in `historyDays`.
  const bins = SEED_BINS.map((seed) => makeBin(seed))

  // Curate the opening state so every part of the demo has something to show:
  // a few bins already full (alerts + route), a few in warning, one sensor
  // offline, one on a low battery.
  setFill(bins[1], rand(88, 94))
  setFill(bins[4], rand(90, 97))
  setFill(bins[10], rand(86, 91))
  setFill(bins[2], rand(62, 74))
  setFill(bins[6], rand(52, 60))
  setFill(bins[13], rand(55, 68))
  setFill(bins[0], rand(20, 35))
  bins[7].isOffline = true
  bins[7]._offlineTicks = randInt(120, 260)
  bins[7].lastUpdated = Date.now() - rand(7, 11) * HOUR
  bins[14].batteryPercentage = round1(rand(9, 16))

  for (const b of bins) b.status = deriveStatus(b)

  const listeners = new Set()
  const snapshot = () => bins.map((b) => ({ ...b }))
  const notify = () => {
    const snap = snapshot()
    listeners.forEach((fn) => fn(snap))
  }

  function collect(bin, now = Date.now()) {
    bin.fillPercentage = round1(rand(1.5, 6))
    bin._pickupInTicks = null
    bin._collectAt = rand(FULL_THRESHOLD + 3, 99)
    bin.lastUpdated = now
    bin.history.push({ timestamp: now, fillPercentage: bin.fillPercentage })
    bin.status = deriveStatus(bin, now)
  }

  function tick() {
    const now = Date.now()
    for (const bin of bins) {
      // -- offline sensors: no uplinks until they "recover"
      if (bin.isOffline) {
        bin._offlineTicks -= 1
        if (bin._offlineTicks <= 0) {
          bin.isOffline = false
          bin.lastUpdated = now // sensor phones home again
        } else {
          bin.status = deriveStatus(bin, now)
          continue
        }
      } else if (Math.random() < 0.0025) {
        // rare dropout — backdate lastUpdated so the UI reads "offline" right
        // away instead of waiting 6 real hours (demo-only shortcut)
        bin.isOffline = true
        bin._offlineTicks = randInt(45, 160)
        bin.lastUpdated = now - OFFLINE_AFTER_MS - rand(0.5, 3) * HOUR
        bin.status = 'offline'
        continue
      }

      // -- a full bin gets a truck dispatched within a few ticks
      if (bin._pickupInTicks != null) {
        bin._pickupInTicks -= 1
        if (bin._pickupInTicks <= 0) {
          collect(bin, now)
          continue
        }
      } else if (bin.fillPercentage >= bin._collectAt) {
        bin._pickupInTicks = randInt(2, 7)
      }

      // -- fresh uplink: a few compressed hours of waste accumulation
      const hoursElapsed = rand(1, 2.5)
      const gained = bin._fillRatePerDay * (hoursElapsed / 24) * rand(0.35, 1.65)
      bin.fillPercentage = round1(clamp(bin.fillPercentage + gained, 0, 100))
      bin.batteryPercentage = round1(clamp(bin.batteryPercentage - rand(0.005, 0.02), 0, 100))
      bin.lastUpdated = now
      bin.history.push({ timestamp: now, fillPercentage: bin.fillPercentage })
      if (bin.history.length > 2000) bin.history.splice(0, bin.history.length - 2000)
      bin.status = deriveStatus(bin, now)
    }
    notify()
  }

  let timer = setInterval(tick, TICK_MS)

  return {
    getBins: snapshot,

    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    addBin({ name, address, type, lat, lng }) {
      // new deployments start close to empty with a short history — pass
      // historyDays straight to makeBin instead of throwing away a freshly
      // generated 30-day history and building a second one
      const bin = makeBin(
        {
          name: name || 'New bin',
          address: address || '—',
          type: type || 'Public bin',
          lat: lat ?? 43.652 + rand(-0.01, 0.01),
          lng: lng ?? -79.385 + rand(-0.014, 0.014),
        },
        7,
      )
      setFill(bin, rand(4, 18))
      bin.status = deriveStatus(bin)
      bins.push(bin)
      notify()
      return { ...bin }
    },

    removeBin(id) {
      const i = bins.findIndex((b) => b.id === id)
      if (i !== -1) bins.splice(i, 1)
      notify()
    },

    markCollected(id) {
      const bin = bins.find((b) => b.id === id)
      if (!bin) return
      bin.isOffline = false
      collect(bin)
      notify()
    },

    setPaused(paused) {
      clearInterval(timer)
      timer = null
      if (!paused) timer = setInterval(tick, TICK_MS)
    },
  }
}

export const simulator = createSimulator()
