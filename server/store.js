// In-memory bin registry for the live backend. This is the real-hardware
// counterpart to src/simulator.js — same bin shape, same status rules
// (imported from src/status.js so the two can never disagree), but state
// changes arrive from actual sensor uplinks instead of a setInterval tick.
//
// In-memory is fine for a prototype with a handful of bins; swap this file
// for a real database (SQLite/Postgres) once you need history to survive a
// server restart.

import { deriveStatus } from '../src/status.js'
import { OFFLINE_AFTER_MS } from '../src/config.js'

const CAPACITY_BY_TYPE = {
  'Public bin': 120,
  Dumpster: 1100,
  'Roll-off container': 3000,
}

const bins = new Map() // id -> bin
const byDevice = new Map() // deviceId -> id
let nextId = 1

function snapshot() {
  return [...bins.values()]
    .map((b) => ({ ...b, history: b.history.slice(-500) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function getBins() {
  return snapshot()
}

/** Register a bin/device — the equivalent of provisioning a new sensor. */
export function addBin({ name, address, type, lat, lng, deviceId, network }) {
  const id = `bin-${nextId++}`
  const bin = {
    id,
    name: name || 'New bin',
    address: address || '—',
    lat: Number(lat) || 0,
    lng: Number(lng) || 0,
    type: type || 'Public bin',
    capacityLiters: CAPACITY_BY_TYPE[type] ?? 120,
    deviceId: deviceId || `SN-${id}`,
    network: network || 'LoRaWAN',
    fillPercentage: 0,
    batteryPercentage: 100,
    lastUpdated: Date.now(),
    isOffline: false,
    history: [],
  }
  bin.status = deriveStatus(bin)
  bins.set(id, bin)
  byDevice.set(bin.deviceId, id)
  return { ...bin }
}

export function removeBin(id) {
  const bin = bins.get(id)
  if (bin) byDevice.delete(bin.deviceId)
  bins.delete(id)
}

export function markCollected(id) {
  const bin = bins.get(id)
  if (!bin) return null
  const now = Date.now()
  bin.fillPercentage = 0
  bin.isOffline = false
  bin.lastUpdated = now
  bin.history.push({ timestamp: now, fillPercentage: 0 })
  bin.status = deriveStatus(bin, now)
  return { ...bin }
}

/**
 * Apply one uplink from a device. `deviceId` must already be registered
 * (via addBin) — this mirrors real fleets, where a sensor's serial is
 * provisioned before it's allowed to report. Returns the updated bin, or
 * null if the deviceId isn't known.
 */
export function ingestUplink({ deviceId, fillPercentage, batteryPercentage, lat, lng }) {
  const id = byDevice.get(deviceId)
  if (!id) return null
  const bin = bins.get(id)
  const now = Date.now()

  if (fillPercentage != null) bin.fillPercentage = Math.min(100, Math.max(0, Number(fillPercentage)))
  if (batteryPercentage != null) bin.batteryPercentage = Math.min(100, Math.max(0, Number(batteryPercentage)))
  if (lat != null) bin.lat = Number(lat)
  if (lng != null) bin.lng = Number(lng)
  bin.isOffline = false
  bin.lastUpdated = now
  bin.history.push({ timestamp: now, fillPercentage: bin.fillPercentage })
  bin.status = deriveStatus(bin, now)
  return { ...bin }
}

/** Sweep for sensors that have gone quiet — call this on an interval. */
export function sweepOffline() {
  const now = Date.now()
  let changed = false
  for (const bin of bins.values()) {
    if (!bin.isOffline && now - bin.lastUpdated > OFFLINE_AFTER_MS) {
      bin.isOffline = true
      bin.status = deriveStatus(bin, now)
      changed = true
    }
  }
  return changed
}
