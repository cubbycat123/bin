/* ============================================================================
 * LIVE SENSOR DATA LAYER
 * ============================================================================
 * The app's only source of bin data, backed by the Express + WebSocket server
 * in server/. There is no simulated alternative: a bin exists here because a
 * device was provisioned for it, and its fill level moves because that device
 * reported a reading.
 *
 * Flow: server/index.js persists each uplink to SQLite, then pushes the one
 * bin that changed over the WebSocket. This module keeps a local cache in sync
 * and re-renders whatever's subscribed — the dashboard updates the instant a
 * reading lands, no polling involved.
 *
 * Socket messages:
 *   { type: 'bins', bins }        full snapshot — sent once, on (re)connect
 *   { type: 'bin', bin }          one bin changed; merged into the cache
 *   { type: 'bin-removed', id }   one bin de-provisioned
 *
 * History is NOT part of a bin. It's fetched per bin, on demand, through
 * getHistory() — see GET /api/bins/:id/history.
 * ==========================================================================*/

let bins = []
const listeners = new Set()

// Connection state, so the UI can tell "no devices are provisioned" apart from
// "the backend isn't answering" — they look identical otherwise, and only one
// of them is the user's problem.
let status = { connection: 'connecting', loaded: false }
const statusListeners = new Set()

let socket = null
let reconnectTimer = null
let reconnectDelay = 1000
let started = false
// Once the socket has spoken, it's the authority: a slower initial fetch must
// not overwrite a delta that already arrived.
let socketHasSpoken = false

const byName = (a, b) => a.name.localeCompare(b.name)

function notify() {
  for (const fn of listeners) fn(bins)
}

function setStatus(patch) {
  status = { ...status, ...patch }
  for (const fn of statusListeners) fn(status)
}

/** Merge a single-bin delta into the cache, keeping the server's ordering. */
function mergeBin(bin) {
  bins = [...bins.filter((b) => b.id !== bin.id), bin].sort(byName)
  notify()
}

function connect() {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  socket = new WebSocket(`${proto}://${window.location.host}/ws`)

  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    socketHasSpoken = true

    if (msg.type === 'bins') {
      bins = [...msg.bins].sort(byName)
      setStatus({ loaded: true })
      notify()
    } else if (msg.type === 'bin') {
      mergeBin(msg.bin)
    } else if (msg.type === 'bin-removed') {
      bins = bins.filter((b) => b.id !== msg.id)
      notify()
    }
  }

  socket.onopen = () => {
    reconnectDelay = 1000
    setStatus({ connection: 'live' })
  }

  socket.onclose = () => {
    setStatus({ connection: 'offline' })
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(connect, reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, 15000)
  }

  socket.onerror = () => socket.close()
}

async function loadInitial() {
  try {
    const res = await fetch('/api/bins')
    if (!res.ok) throw new Error(res.status)
    const initial = await res.json()
    // The socket's snapshot covers this; only paint from the fetch if it won
    // the race, otherwise it would clobber deltas received in the meantime.
    if (!socketHasSpoken) {
      bins = [...initial].sort(byName)
      notify()
    }
    setStatus({ loaded: true })
  } catch {
    // The WebSocket populates state once it's up; a failed initial fetch just
    // means the dashboard starts empty for a moment.
  }
}

// Only opens the socket/fetch once something actually reads or subscribes,
// so importing this module stays side-effect-free.
function ensureConnected() {
  if (started) return
  started = true
  connect()
  loadInitial()
}

async function request(url, options) {
  const res = await fetch(url, options)
  if (!res.ok) {
    const detail = await res
      .json()
      .then((body) => body?.error)
      .catch(() => null)
    throw new Error(detail || `${url} failed: ${res.status}`)
  }
  return res.status === 204 ? null : res.json()
}

const postJson = (url, body) =>
  request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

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

  getStatus: () => {
    ensureConnected()
    return status
  },

  subscribeStatus(fn) {
    ensureConnected()
    statusListeners.add(fn)
    fn(status)
    return () => statusListeners.delete(fn)
  },

  /** Fill-level history for one bin, oldest first. Fetched on demand. */
  getHistory(id, days = 30) {
    return request(`/api/bins/${encodeURIComponent(id)}/history?days=${days}`)
  },

  addBin(fields) {
    return postJson('/api/bins', fields)
  },

  removeBin(id) {
    return request(`/api/bins/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  markCollected(id) {
    return postJson(`/api/bins/${encodeURIComponent(id)}/collect`, {})
  },
}
