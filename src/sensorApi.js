/* ============================================================================
 * LIVE SENSOR DATA LAYER
 * ============================================================================
 * Real-hardware counterpart to src/simulator.js — same public interface
 * (getBins, subscribe, addBin, removeBin, markCollected), backed by the
 * Express + WebSocket server in server/index.js instead of a setInterval.
 *
 * Flow: server/index.js holds the current state and pushes the full bin
 * list over a WebSocket every time a sensor uplink lands (see
 * server/store.js#ingestUplink). This module keeps a local cache in sync
 * with that socket and re-renders whatever's subscribed — the dashboard
 * updates the instant a reading arrives, no polling involved.
 *
 * Swap this in for the simulator by setting VITE_DATA_SOURCE=live (see
 * src/dataSource.js) once there's a backend running to talk to.
 * ==========================================================================*/

let bins = []
const listeners = new Set()
let socket = null
let reconnectTimer = null
let reconnectDelay = 1000
let started = false

function notify() {
  for (const fn of listeners) fn(bins)
}

function connect() {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  socket = new WebSocket(`${proto}://${window.location.host}/ws`)

  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.type === 'bins') {
      bins = msg.bins
      notify()
    }
  }

  socket.onopen = () => {
    reconnectDelay = 1000
  }

  socket.onclose = () => {
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(connect, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, 15000)
  }

  socket.onerror = () => socket.close()
}

async function loadInitial() {
  try {
    const res = await fetch('/api/bins')
    bins = await res.json()
    notify()
  } catch {
    // WebSocket connection will populate state once it's up; a failed
    // initial fetch just means the dashboard starts empty for a moment.
  }
}

// Only opens the socket/fetch once something actually subscribes or reads —
// importing this module (e.g. as the unused half of dataSource.js) must
// stay side-effect-free.
function ensureConnected() {
  if (started) return
  started = true
  connect()
  loadInitial()
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${url} failed: ${res.status}`)
  return res.json()
}

export const sensorApi = {
  getBins: () => {
    ensureConnected()
    return bins
  },

  subscribe(fn) {
    ensureConnected()
    listeners.add(fn)
    fn(bins)
    return () => listeners.delete(fn)
  },

  addBin(fields) {
    return postJson('/api/bins', fields)
  },

  async removeBin(id) {
    await fetch(`/api/bins/${id}`, { method: 'DELETE' })
  },

  markCollected(id) {
    return postJson(`/api/bins/${id}/collect`, {})
  },

  // Pausing only makes sense for the simulated clock — live sensors report
  // on their own schedule regardless of what the UI does.
  setPaused() {},
}
