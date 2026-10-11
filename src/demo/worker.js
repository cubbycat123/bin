// One simulated fleet shared by every demo page open in this browser: the
// dashboard and the crew phone on the website are separate frames, and this is
// what lets a tap on the phone show up on the dashboard, the way the real
// server's WebSocket does. See demoApi.js for the page side.

import { createSimulation, TICK_MS } from './simulation.js'

const OPS = new Set(['history', 'collect', 'add', 'simulate', 'remove', 'reset'])

const sim = createSimulation()
const ports = new Set()

sim.subscribe((message) => {
  for (const port of ports) port.postMessage(message)
})
setInterval(() => sim.tick(), TICK_MS)

self.onconnect = (event) => {
  const port = event.ports[0]
  ports.add(port)
  port.onmessage = ({ data }) => {
    if (data?.op === 'bye') {
      ports.delete(port)
      return
    }
    const { id, op, args = [] } = data ?? {}
    if (!OPS.has(op)) return
    try {
      port.postMessage({ type: 'reply', id, ok: true, value: sim[op](...args) })
    } catch (err) {
      port.postMessage({ type: 'reply', id, ok: false, error: err.message })
    }
  }
  port.postMessage({ type: 'bins', bins: sim.snapshot() })
}
