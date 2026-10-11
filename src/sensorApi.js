/* ============================================================================
 * LIVE SENSOR DATA LAYER
 * ============================================================================
 * The app's only source of bin data, backed by the Express + WebSocket server
 * in server/. It carries both real sensor readings and explicitly labelled
 * simulation readings through the same API and WebSocket.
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
// `role` is what the logged-in session may do: 'supervisor', 'crew', or null
// while unknown. The session cookie is httpOnly, so the page learns its role
// from the server (GET /api/session, or the login response).
// `simulation`: whether this server allows demo bins (off by default in
// production), so the page only offers the button where it works.
let status = { connection: 'connecting', loaded: false, role: null, offlineSince: null, simulation: false }
const statusListeners = new Set()

let socket = null
let reconnectTimer = null
let reconnectDelay = 1000
let started = false
// Once the socket has spoken, it's the authority: a slower initial fetch must
// not overwrite a delta that already arrived.
let socketHasSpoken = false
// Set once a request comes back 401. The backend now requires a login (see
// server/session.js) — while this is true the WebSocket reconnect loop backs
// off to a slow poll instead of retrying every couple of seconds, since it's
// going to keep failing the same way until someone logs in.
let unauthorized = false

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
    setStatus({ connection: 'live', offlineSince: null })
    // The first session check may have failed while the server was down.
    if (!status.role) checkSession()
  }

  socket.onclose = () => {
    // A missing/expired session cookie fails the handshake itself — the
    // browser's WebSocket API has no way to expose *why* an upgrade failed,
    // it just looks like a closed connection, identical to the backend being
    // down. loadInitial()'s plain fetch() is what actually detects "not
    // logged in" via a real 401 response; this only avoids hammering a
    // socket that's going to keep failing the same way once that's known.
    if (!unauthorized) {
      // offlineSince: when the data on screen stopped being live. Kept from
      // the first failure, not reset by each failed reconnect attempt.
      setStatus({ connection: 'offline', offlineSince: status.offlineSince ?? Date.now() })
      checkSession()
    }
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(connect, unauthorized ? 15000 : reconnectDelay)
    reconnectDelay = Math.min(reconnectDelay * 2, 15000)
  }

  socket.onerror = () => socket.close()
}

// A closed socket doesn't say *why*: the server could be down, or the session
// could have ended (expired, logged out elsewhere, or a server restart — the
// signing key is regenerated at boot, see server/session.js). Without this
// check an open dashboard would sit "offline" and retry forever instead of
// showing the login. A plain fetch can see the 401 that the WebSocket API
// hides. The same call tells the page which role it's logged in as.
async function checkSession() {
  try {
    const res = await fetch('/api/session')
    if (res.status === 401) {
      unauthorized = true
      setStatus({ connection: 'unauthorized', role: null })
      return
    }
    if (!res.ok) return
    const { role, simulation = false } = await res.json()
    if (role && (role !== status.role || simulation !== status.simulation)) setStatus({ role, simulation })
  } catch {
    // Server unreachable — stay "offline"; the reconnect loop keeps trying.
  }
}

async function loadInitial() {
  checkSession()
  try {
    const res = await fetch('/api/bins')
    if (res.status === 401) {
      unauthorized = true
      setStatus({ connection: 'unauthorized', loaded: true, role: null })
      return
    }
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
  let res
  try {
    res = await fetch(url, options)
  } catch {
    // fetch only rejects when no response came back at all (offline, server
    // down, request cancelled). The browser's own text for that is "Failed to
    // fetch", which means nothing to the person who just tapped a button.
    throw new Error("Can't reach the server. Check your connection and try again.")
  }
  // A session can expire mid-use (12h TTL, or the server restarted — see
  // server/session.js). Flip to the login gate rather than surfacing this as
  // just another failed request.
  if (res.status === 401) {
    unauthorized = true
    setStatus({ connection: 'unauthorized', role: null })
  }
  if (!res.ok) {
    const detail = await res
      .json()
      .then((body) => body?.error)
      .catch(() => null)
    if (url === '/api/simulations' && res.status === 404) {
      throw new Error('The BinSight server needs a restart before simulations will work. Restart the app, then refresh this page.')
    }
    throw new Error(detail || `${url} failed: ${res.status}`)
  }
  return res.status === 204 ? null : res.json()
}

const postJson = (url, body, extra) =>
  request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...extra,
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

  /** Fill-level history for one bin: { points (oldest first), readings,
   * collections, complete }. Chart-sized unless `full` (for CSV export). */
  getHistory(id, days = 30, { full = false } = {}) {
    return request(`/api/bins/${encodeURIComponent(id)}/history?days=${days}${full ? '&full=1' : ''}`)
  },

  addBin(fields) {
    return postJson('/api/bins', fields)
  },

  createSimulations(count) {
    return postJson('/api/simulations', { count })
  },

  removeBin(id) {
    return request(`/api/bins/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  markCollected(id) {
    // keepalive lets the request outlive the page: the crew worklist saves
    // pending taps as the tab is hidden or closed, and without it the browser
    // can cancel the request mid-flight.
    return postJson(`/api/bins/${encodeURIComponent(id)}/collect`, {}, { keepalive: true })
  },

  /**
   * Try a password (supervisor or crew). Resolves to { ok: true } or
   * { ok: false, reason } with reason 'wrong' | 'rate-limited' | 'network' |
   * 'server', so the login screen can say what actually happened — "wrong
   * password" for a lockout or a dead connection sends people retyping a
   * password that was right. Never rejects.
   */
  async login(password) {
    let res
    try {
      res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
    } catch {
      return { ok: false, reason: 'network' }
    }
    if (res.status === 429) return { ok: false, reason: 'rate-limited' }
    if (res.status === 401) return { ok: false, reason: 'wrong' }
    if (!res.ok) return { ok: false, reason: 'server' }
    const { role = null, simulation = false } = await res.json().catch(() => ({}))

    unauthorized = false
    reconnectDelay = 1000
    clearTimeout(reconnectTimer)
    setStatus({ connection: 'connecting', role, simulation })
    connect()
    loadInitial()
    return { ok: true }
  },

  async logout() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {})
    unauthorized = true
    bins = []
    notify()
    setStatus({ connection: 'unauthorized', loaded: false, role: null })
    socket?.close()
  },
}
