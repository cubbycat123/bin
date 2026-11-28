// Persistent bin registry + sensor log.
//
// Two tables (see server/db.js for the schema):
//
//   bins     — one mutable row per provisioned device, holding current state.
//              This is what the dashboard renders.
//   readings — append-only sensor log. Every uplink lands here first and is
//              never rewritten; the history charts are a query over it.
//
// Status derivation is imported from src/status.js, the same module the
// frontend uses, so the server and the UI can't disagree about what counts as
// "full" or "offline".
//
// Every function here is synchronous — SQLite writes are, so the caller
// always knows a reading is durable by the time the call returns. That's what
// makes "persist, then broadcast" in index.js a real guarantee and not a
// hopeful ordering.

import { db, transaction, nextSequence } from './db.js'
import { deriveStatus } from '../src/status.js'
import { OFFLINE_AFTER_MS } from '../src/config.js'

const TYPES = ['Public bin', 'Dumpster', 'Roll-off container']

const CAPACITY_BY_TYPE = {
  'Public bin': 120,
  Dumpster: 1100,
  'Roll-off container': 3000,
}

// Points on one chart, and rows in one CSV export (a sensor reporting every
// 30 minutes sends ~17,500 a year; one reporting every minute, 43,200 a month).
const MAX_HISTORY_POINTS = 5000
const MAX_EXPORT_POINTS = 100000

// Field limits for provisioning. Generous for real data, small enough that a
// pasted megabyte can't land in the registry (or in a chart tooltip).
const MAX_NAME_LENGTH = 100
const MAX_ADDRESS_LENGTH = 200
const MAX_NETWORK_LENGTH = 40
const MAX_CAPACITY_LITERS = 100000

// Real device serials are a few dozen characters at most (LoRaWAN DevEUIs are
// 16 hex chars). This isn't a format constraint — hardware varies — just a
// backstop. One constant for both registering a bin and receiving its uplinks:
// when only the uplink side enforced it, a bin could be registered with an ID
// that could then never report.
export const MAX_DEVICE_ID_LENGTH = 128

/** Error with an HTTP status attached, so routes can translate without guessing. */
export class StoreError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'StoreError'
    this.status = status
  }
}

// --------------------------------------------------------------------------
// row <-> API shape
// --------------------------------------------------------------------------

// Note: no `history` field. History is large, changes on every uplink, and is
// only ever looked at one bin at a time — it lives behind
// GET /api/bins/:id/history instead of being inlined into every snapshot.
function toBin(row) {
  const bin = {
    id: row.id,
    name: row.name,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    type: row.type,
    capacityLiters: row.capacity_liters,
    deviceId: row.device_id,
    network: row.network,
    simulated: row.is_simulated === 1,
    fillPercentage: row.fill_percentage,
    batteryPercentage: row.battery_percentage,
    lastUpdated: row.last_updated,
    lastDeviceTime: row.last_device_time ?? null,
    lastFCnt: row.last_f_cnt ?? null,
    isOffline: row.is_offline === 1,
  }
  bin.status = deriveStatus(bin)
  return bin
}

const selectBinById = db.prepare('SELECT * FROM bins WHERE id = ?')
const selectBinByDevice = db.prepare('SELECT * FROM bins WHERE device_id = ?')
const selectAllBins = db.prepare('SELECT * FROM bins')

const insertReading = db.prepare(`
  INSERT INTO readings
    (bin_id, device_id, f_cnt, join_session, fill_percentage, battery_percentage, received_at, device_time, source)
  VALUES
    ($binId, $deviceId, $fCnt, $session, $fill, $battery, $receivedAt, $deviceTime, $source)
  ON CONFLICT(device_id, join_session, f_cnt) WHERE f_cnt IS NOT NULL DO NOTHING
`)

// A device that rejoins the network (a battery swap does this) restarts its
// frame counter near 0. Without noticing, every reading after the swap looks
// like an old duplicate or a stale out-of-order frame, so the bin would stop
// updating and eventually be flagged offline while still transmitting.
//
// Both conditions must hold, so ordinary retries aren't mistaken for a rejoin:
//   - the counter dropped by more than any plausible reordering (a retried
//     webhook arrives a frame or two late, not tens of frames late), and
//   - the device was quiet for a while first (a retry lands minutes after the
//     frame it duplicates; a rejoin follows an actual power-down).
// A device that rejoins after fewer than REJOIN_FRAME_DROP frames isn't caught
// here, but it recovers by itself once its counter passes the old one.
const REJOIN_FRAME_DROP = 10
const REJOIN_MIN_SILENCE_MS = 10 * 60 * 1000

function looksLikeRejoin(row, fCnt, receivedAt) {
  return (
    fCnt != null &&
    row.last_f_cnt != null &&
    fCnt < row.last_f_cnt - REJOIN_FRAME_DROP &&
    receivedAt - row.last_updated >= REJOIN_MIN_SILENCE_MS
  )
}

// --------------------------------------------------------------------------
// reads
// --------------------------------------------------------------------------

export function getBins() {
  return selectAllBins
    .all()
    .map(toBin)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function getBin(id) {
  const row = selectBinById.get(id)
  return row ? toBin(row) : null
}

/** Is a bin registered with this device ID? */
export function hasDevice(deviceId) {
  return Boolean(selectBinByDevice.get(deviceId))
}

const IN_RANGE = `bin_id = $id AND fill_percentage IS NOT NULL AND COALESCE(device_time, received_at) >= $since`
const HISTORY_COLUMNS = 'fill_percentage, battery_percentage, received_at, device_time, source'

function toPoint(r) {
  return {
    timestamp: r.device_time ?? r.received_at,
    receivedAt: r.received_at,
    deviceTime: r.device_time ?? null,
    fillPercentage: r.fill_percentage,
    batteryPercentage: r.battery_percentage,
    // 'uplink' (the sensor said so) or 'collection' (a person marked the bin
    // emptied). Lets the UI tell a real pickup from a sensor reading that
    // merely dropped.
    source: r.source,
  }
}

/**
 * Fill-level history for one bin, oldest point first:
 * { points, readings, collections, downsampled }.
 *
 * Each point carries both clocks: `timestamp` is what the chart plots (device
 * time when the sensor reported one, receipt time otherwise) and `receivedAt`
 * is when this server actually saw it. A reading buffered on the device for
 * six hours plots at the hour it was taken, not the hour it arrived.
 *
 * A range with more than MAX_HISTORY_POINTS readings is thinned to the fullest
 * reading per time slot (every pickup is kept), so a chart labelled "30 days"
 * really covers 30 days. It used to keep only the newest 5,000, which for a
 * sensor reporting every minute was the last three and a half days. `readings`
 * and `collections` always count everything in the range. `full: true` skips
 * the thinning (for CSV export), up to MAX_EXPORT_POINTS.
 */
export function getHistory(id, { days = 30, full = false } = {}) {
  if (!selectBinById.get(id)) return null

  const span = Math.min(Math.max(Number(days) || 30, 1), 3650)
  const now = Date.now()
  const since = now - span * 24 * 60 * 60 * 1000

  const { readings, collections } = db
    .prepare(
      `SELECT COUNT(*) AS readings, COALESCE(SUM(source = 'collection'), 0) AS collections
         FROM readings WHERE ${IN_RANGE}`,
    )
    .get({ id, since })

  const limit = full ? MAX_EXPORT_POINTS : MAX_HISTORY_POINTS
  let rows
  if (readings <= limit || full) {
    rows = db
      .prepare(
        `SELECT ${HISTORY_COLUMNS} FROM readings WHERE ${IN_RANGE}
          ORDER BY COALESCE(device_time, received_at) DESC LIMIT $limit`,
      )
      .all({ id, since, limit })
      .reverse()
  } else {
    // One point per slot, the fullest: what matters on this chart is how close
    // a bin came to overflowing. SQLite fills the bare columns from the row
    // that has the MAX. Pickups are few and are what explain each drop, so
    // they're all kept. (CAST: the driver binds JS numbers as REAL, which
    // would make this a real division and every reading its own slot.)
    const slot = Math.ceil((now - since) / (MAX_HISTORY_POINTS - 500))
    rows = db
      .prepare(
        `SELECT ${HISTORY_COLUMNS} FROM (
           SELECT MAX(fill_percentage) AS fill_percentage, battery_percentage, received_at, device_time, source
             FROM readings WHERE ${IN_RANGE} AND source <> 'collection'
            GROUP BY COALESCE(device_time, received_at) / CAST($slot AS INTEGER)
           UNION ALL
           SELECT ${HISTORY_COLUMNS} FROM readings WHERE ${IN_RANGE} AND source = 'collection'
         )
         ORDER BY COALESCE(device_time, received_at)`,
      )
      .all({ id, since, slot })
  }

  // complete: false when the points are a thinned chart, or an export that hit
  // its cap — either way, not every reading in the range.
  return { points: rows.map(toPoint), readings, collections, complete: rows.length === readings }
}

// --------------------------------------------------------------------------
// registry
// --------------------------------------------------------------------------

// Strict on purpose. Number(null), Number('') and Number([]) are all 0, so a
// loose check turned "no coordinate given" into a bin at (0, 0) — in the ocean,
// with a pin that looks perfectly real.
function coordinate(value, name, limit) {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN
  if (!Number.isFinite(n) || Math.abs(n) > limit) {
    throw new StoreError(`${name} must be a number between -${limit} and ${limit}`)
  }
  return n
}

// Characters no name, address or serial legitimately contains: control
// characters (a newline in a name breaks the CSV export and forges log lines)
// and the invisible zero-width and "display right-to-left" marks, which make
// text show differently from what it is (a bin that looks like "Main St" but
// isn't, in a list a crew drives by).
const HIDDEN_CHARS = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/

/** Optional free-text field: blank/missing falls back, anything but text or
 * anything too long is rejected rather than silently stringified or cut. */
function text(value, field, max, fallback) {
  if (value == null || value === '') return fallback
  if (typeof value !== 'string') throw new StoreError(`${field} must be text`)
  const trimmed = value.trim()
  if (!trimmed) return fallback
  if (trimmed.length > max) throw new StoreError(`${field} must be ${max} characters or fewer`)
  if (HIDDEN_CHARS.test(trimmed)) throw new StoreError(`${field} contains control or invisible characters`)
  return trimmed
}

/** Provision a bin/device. Nothing may report until it exists here. */
export function addBin(fields = {}, { simulated = false } = {}) {
  if (fields.type != null && fields.type !== '' && !TYPES.includes(fields.type)) {
    throw new StoreError(`type must be one of: ${TYPES.join(', ')}`)
  }
  const type = TYPES.includes(fields.type) ? fields.type : TYPES[0]
  const name = text(fields.name, 'name', MAX_NAME_LENGTH, 'New bin')
  const address = text(fields.address, 'address', MAX_ADDRESS_LENGTH, '—')
  const lat = coordinate(fields.lat, 'lat', 90)
  const lng = coordinate(fields.lng, 'lng', 180)
  const network = text(fields.network, 'network', MAX_NETWORK_LENGTH, 'LoRaWAN')

  let capacity = CAPACITY_BY_TYPE[type]
  if (fields.capacityLiters != null && fields.capacityLiters !== '') {
    const liters = Number(fields.capacityLiters)
    if (!Number.isFinite(liters) || liters < 1 || liters > MAX_CAPACITY_LITERS) {
      throw new StoreError(`capacityLiters must be a number between 1 and ${MAX_CAPACITY_LITERS}`)
    }
    capacity = Math.round(liters)
  }
  const requestedDeviceId = text(fields.deviceId, 'deviceId', MAX_DEVICE_ID_LENGTH, '')
  // A serial with a space in it is a typo (or two IDs pasted together), and a
  // sensor reporting under it would never be matched.
  if (/\s/.test(requestedDeviceId)) throw new StoreError('deviceId must not contain spaces')

  return transaction(() => {
    const id = `bin-${nextSequence('bin_id')}`
    const deviceId = requestedDeviceId || `SN-${id}`

    // Checked rather than caught: the UNIQUE index would reject this too, but
    // a deliberate lookup gives the operator the actual reason instead of a
    // driver-specific constraint message.
    if (selectBinByDevice.get(deviceId)) {
      throw new StoreError(`device "${deviceId}" is already registered to another bin`, 409)
    }

    const now = Date.now()
    db.prepare(
      `INSERT INTO bins
         (id, name, address, lat, lng, type, capacity_liters, device_id, network,
          fill_percentage, battery_percentage, last_updated, is_offline, is_simulated, created_at)
       VALUES
         ($id, $name, $address, $lat, $lng, $type, $capacity, $deviceId, $network,
          0, 100, $now, 0, $simulated, $now)`,
    ).run({ id, name, address, lat, lng, type, capacity, deviceId, network, simulated: simulated ? 1 : 0, now })

    // No synthetic first reading: the chart stays empty until the device
    // actually reports, which is the honest thing for a sensor log to show.
    return toBin(selectBinById.get(id))
  })
}

/** De-provision. The FK cascade takes this bin's readings with it. */
export function removeBin(id) {
  return db.prepare('DELETE FROM bins WHERE id = ?').run(id).changes > 0
}

/**
 * Operator marks a bin as emptied.
 *
 * Deliberately does NOT touch last_updated or is_offline: those describe the
 * *sensor*, and a crew emptying a bin says nothing about whether its radio is
 * still alive. A dead sensor on a freshly emptied bin keeps reading "offline"
 * — which is true, and is the whole point of tracking it.
 *
 * Idempotent: if the newest thing on record for this bin is already a pickup,
 * there's been no sensor reading since, so a second tap — a retry after a lost
 * response, a double-click, two crew members at the same bin — changes nothing.
 * Otherwise one real pickup would be counted as several.
 */
export function markCollected(id) {
  const row = selectBinById.get(id)
  if (!row) return null

  return transaction(() => {
    const latest = db.prepare('SELECT source FROM readings WHERE bin_id = ? ORDER BY id DESC LIMIT 1').get(id)
    if (latest?.source === 'collection') return toBin(selectBinById.get(id))

    const now = Date.now()
    insertReading.run({
      binId: id,
      deviceId: row.device_id,
      fCnt: null,
      session: row.join_session,
      fill: 0,
      battery: row.battery_percentage,
      receivedAt: now,
      deviceTime: null,
      source: 'collection',
    })
    db.prepare('UPDATE bins SET fill_percentage = 0 WHERE id = ?').run(id)
    return toBin(selectBinById.get(id))
  })
}

// --------------------------------------------------------------------------
// ingest
// --------------------------------------------------------------------------

/**
 * Persist one uplink. Expects an already-validated reading from
 * server/ingest.js — this half is only concerned with storage and ordering.
 *
 * Returns one of:
 *   { status: 'unknown-device' }                     device isn't provisioned
 *   { status: 'duplicate', fCnt }                    already stored, ignored
 *   { status: 'accepted', bin, gap, stale, rejoined } written
 *
 * `gap` is how many frame counters were skipped since the last uplink, and
 * `stale` marks a reading that arrived out of order — it's kept in the log
 * but doesn't overwrite newer live state. `rejoined` marks the first reading
 * of a new join session: the device restarted its frame counter (see
 * looksLikeRejoin).
 */
export function ingestUplink(reading) {
  const { deviceId, fCnt = null } = reading
  const row = selectBinByDevice.get(deviceId)
  if (!row) return { status: 'unknown-device' }

  const receivedAt = reading.receivedAt ?? Date.now()
  const deviceTime = reading.deviceTime ?? null
  const fill = reading.fillPercentage ?? null
  const battery = reading.batteryPercentage ?? null

  return transaction(() => {
    // A rejoin starts a new session, so the restarted counter can't collide
    // with the old session's readings in the dedup index.
    const rejoined = looksLikeRejoin(row, fCnt, receivedAt)
    const session = row.join_session + (rejoined ? 1 : 0)

    const written = insertReading.run({
      binId: row.id,
      deviceId,
      fCnt,
      session,
      fill,
      battery,
      receivedAt,
      deviceTime,
      source: 'uplink',
    })

    // changes === 0 means the (device_id, join_session, f_cnt) triple was
    // already stored: a network-server retry of a webhook we already handled.
    // Not an error — just nothing left to do.
    if (written.changes === 0) return { status: 'duplicate', fCnt, bin: toBin(row) }

    // Skipped frames only mean something within one session; after a rejoin
    // the counter restarted, so the distance from the old value says nothing.
    const gap =
      !rejoined && fCnt != null && row.last_f_cnt != null && fCnt > row.last_f_cnt + 1
        ? fCnt - row.last_f_cnt - 1
        : 0

    // Out-of-order delivery is normal on a retry queue. The reading belongs in
    // the log either way, but it must not roll the live fill level backwards.
    // A rejoin is the exception: its counter is lower by design, but it is the
    // newest thing the device has said.
    const isNewest =
      rejoined ||
      (fCnt != null && row.last_f_cnt != null ? fCnt > row.last_f_cnt : receivedAt >= row.last_updated)

    if (!isNewest) return { status: 'accepted', stale: true, gap: 0, rejoined: false, bin: toBin(row) }

    db.prepare(
      `UPDATE bins SET
         fill_percentage    = COALESCE($fill, fill_percentage),
         battery_percentage = COALESCE($battery, battery_percentage),
         lat                = COALESCE($lat, lat),
         lng                = COALESCE($lng, lng),
         last_updated       = $receivedAt,
         last_device_time   = COALESCE($deviceTime, last_device_time),
         join_session       = $session,
         last_f_cnt         = CASE WHEN $fCnt IS NULL THEN last_f_cnt
                                   WHEN $rejoined = 1 THEN $fCnt
                                   ELSE MAX(COALESCE(last_f_cnt, -1), $fCnt) END,
         is_offline         = 0
       WHERE id = $id`,
    ).run({
      id: row.id,
      fill,
      battery,
      lat: reading.lat ?? null,
      lng: reading.lng ?? null,
      receivedAt,
      deviceTime,
      fCnt,
      session,
      rejoined: rejoined ? 1 : 0,
    })

    return { status: 'accepted', stale: false, gap, rejoined, bin: toBin(selectBinById.get(row.id)) }
  })
}

/**
 * Retention: delete readings this server received before `cutoff` (ms epoch).
 * Returns how many went. Works in small batches, oldest first, so a first run
 * over years of data never holds the write lock long enough to stall incoming
 * uplinks. Bins themselves are untouched: their current state is in `bins`.
 */
export function pruneReadings(cutoff) {
  const batch = db.prepare(
    'DELETE FROM readings WHERE id IN (SELECT id FROM readings WHERE received_at < ? ORDER BY id LIMIT 5000)',
  )
  let total = 0
  for (;;) {
    const { changes } = batch.run(cutoff)
    total += Number(changes)
    if (changes < 5000) return total
  }
}

/**
 * Flag sensors that have gone quiet. Returns the bins that just flipped to
 * offline so the caller can push those — and only those — to open dashboards.
 */
export function sweepOffline() {
  const now = Date.now()
  const cutoff = now - OFFLINE_AFTER_MS

  const stale = db
    .prepare('SELECT * FROM bins WHERE is_offline = 0 AND last_updated < ?')
    .all(cutoff)

  if (stale.length === 0) return []

  const flag = db.prepare('UPDATE bins SET is_offline = 1 WHERE id = ?')
  return transaction(() => {
    for (const row of stale) flag.run(row.id)
    return stale.map((row) => toBin(selectBinById.get(row.id)))
  })
}
