/* ============================================================================
 * DEMO DATA LAYER
 * ============================================================================
 * Stands in for src/sensorApi.js in the website's demo build (vite --mode
 * demo; the swap happens in vite.config.js). Same methods, same bin and
 * history shapes, so every screen of the real app runs on it unchanged. The
 * readings come from simulation.js instead of a server.
 *
 * Where the browser has SharedWorker, one simulation runs in a worker and
 * every demo frame in the browser talks to it, so the dashboard and the crew
 * phone on the website stay in sync like they do on a real server. Elsewhere
 * (or if the worker fails to start) the page runs its own copy.
 * ==========================================================================*/

import { createSimulation, TICK_MS } from './simulation.js'

// The website's phone frame opens the demo as a crew login (?role=crew).
const role = new URLSearchParams(window.location.search).get('role') === 'crew' ? 'crew' : 'supervisor'
// Where "Exit demo" goes: the website the demo is part of.
const EXIT_URL = '/'
const WORKER_TIMEOUT_MS = 2000

let bins = []
const listeners = new Set()
let status = { connection: 'connecting', loaded: false, role, offlineSince: null, simulation: true }
const statusListeners = new Set()
let transport = null

const byName = (a, b) => a.name.localeCompare(b.name)

function notify() {
  for (const fn of listeners) fn(bins)
}

function setStatus(patch) {
  status = { ...status, ...patch }
  for (const fn of statusListeners) fn(status)
}

// The same three messages the real server's WebSocket sends.
function receive(msg) {
  if (msg.type === 'bins') {
    bins = [...msg.bins].sort(byName)
    if (!status.loaded) setStatus({ connection: 'live', loaded: true })
  } else if (msg.type === 'bin') {
    bins = [...bins.filter((b) => b.id !== msg.bin.id), msg.bin].sort(byName)
  } else if (msg.type === 'bin-removed') {
    bins = bins.filter((b) => b.id !== msg.id)
  } else {
    return
  }
  notify()
}

function runLocally() {
  const sim = createSimulation()
  sim.subscribe(receive)
  receive({ type: 'bins', bins: sim.snapshot() })
  setInterval(() => sim.tick(), TICK_MS)
  return {
    // Async and copied, like a reply from anywhere else would be.
    call: async (op, ...args) => structuredClone(sim[op](...args)),
  }
}

function runInWorker() {
  if (typeof SharedWorker === 'undefined') return null
  let worker
  try {
    worker = new SharedWorker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'binlet-demo' })
  } catch {
    return null
  }

  const pending = new Map()
  let nextId = 1
  let local = null
  let heard = false

  // A worker that never answers (blocked, or broken in this browser) mustn't
  // leave the demo on "Connecting…": run in the page instead.
  const fallBack = () => {
    if (local || heard) return
    local = runLocally()
    for (const [id, { op, args, resolve, reject }] of pending) {
      pending.delete(id)
      local.call(op, ...args).then(resolve, reject)
    }
  }
  const timer = setTimeout(fallBack, WORKER_TIMEOUT_MS)
  worker.onerror = fallBack

  const port = worker.port
  port.onmessage = ({ data }) => {
    if (local) return
    heard = true
    clearTimeout(timer)
    if (data.type !== 'reply') return receive(data)
    const call = pending.get(data.id)
    if (!call) return
    pending.delete(data.id)
    if (data.ok) call.resolve(data.value)
    else call.reject(new Error(data.error))
  }
  port.start()
  window.addEventListener('pagehide', () => port.postMessage({ op: 'bye' }))

  return {
    call(op, ...args) {
      if (local) return local.call(op, ...args)
      return new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { op, args, resolve, reject })
        port.postMessage({ id, op, args })
      })
    },
  }
}

function start() {
  transport ??= runInWorker() ?? runLocally()
}

const call = (op, ...args) => {
  start()
  return transport.call(op, ...args)
}

export const demoApi = {
  getBins: () => {
    start()
    return bins
  },

  subscribe(fn) {
    start()
    listeners.add(fn)
    fn(bins)
    return () => listeners.delete(fn)
  },

  getStatus: () => {
    start()
    return status
  },

  subscribeStatus(fn) {
    start()
    statusListeners.add(fn)
    fn(status)
    return () => statusListeners.delete(fn)
  },

  // Never thinned: the demo's history is small enough to send whole.
  getHistory: (id, days = 30) => call('history', id, days),
  addBin: (fields) => call('add', fields),
  createSimulations: (count) => call('simulate', count),
  removeBin: (id) => call('remove', id),
  markCollected: (id) => call('collect', id),

  /** Not part of the real API: puts the fleet back the way the demo opened. */
  reset: () => call('reset'),

  // There's no login in the demo; "Log out" leaves it.
  async authMethods() {
    return { google: false, password: true, known: true }
  },
  googleSignInUrl: () => EXIT_URL,
  async login() {
    return { ok: true }
  },
  async logout() {
    window.location.assign(EXIT_URL)
  },
}
