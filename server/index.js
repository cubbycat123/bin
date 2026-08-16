// Live data backend for BinSight.
//
// The chain this stands in for:
//
//   trashcan chip --LoRaWAN radio-->  gateway ("router")  -->  Internet
//     --> LoRaWAN network server (The Things Network / ChirpStack / etc.)
//     --> HTTP webhook, decoded payload  -->  POST /api/uplink  (this file)
//     --> broadcast over WebSocket  -->  every open dashboard tab
//
// Until a gateway exists, POST /api/uplink is also exactly what you hit
// directly — by hand, with a script, or straight from a WiFi-capable dev
// board — to prove the "live board updates the instant data arrives" path
// end to end. See server/simulate-uplink.js for a scriptable stand-in sensor.
//
// Swap in a real network server later by pointing its HTTP integration at
// this same endpoint — nothing else in this file, or in the frontend, needs
// to change.

import express from 'express'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as store from './store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = process.env.PORT || 8787
const OFFLINE_SWEEP_MS = 60 * 1000

const app = express()
app.use(express.json())

const httpServer = createServer(app)
const wss = new WebSocketServer({ server: httpServer, path: '/ws' })

function broadcast() {
  const payload = JSON.stringify({ type: 'bins', bins: store.getBins() })
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(payload)
  }
}

wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'bins', bins: store.getBins() }))
})

// --- REST API ---------------------------------------------------------

app.get('/api/bins', (req, res) => {
  res.json(store.getBins())
})

// Device provisioning: register a bin/sensor before it's allowed to report.
app.post('/api/bins', (req, res) => {
  const bin = store.addBin(req.body ?? {})
  broadcast()
  res.status(201).json(bin)
})

app.delete('/api/bins/:id', (req, res) => {
  store.removeBin(req.params.id)
  broadcast()
  res.status(204).end()
})

app.post('/api/bins/:id/collect', (req, res) => {
  const bin = store.markCollected(req.params.id)
  if (!bin) return res.status(404).json({ error: 'unknown bin id' })
  broadcast()
  res.json(bin)
})

// The endpoint every sensor reading ultimately lands on, whether it comes
// from a real LoRaWAN network server's webhook or a manual test uplink.
// Body: { deviceId, fillPercentage, batteryPercentage, lat?, lng? }
app.post('/api/uplink', (req, res) => {
  const bin = store.ingestUplink(req.body ?? {})
  if (!bin) {
    return res.status(404).json({
      error: `unknown deviceId "${req.body?.deviceId}" — register it first with POST /api/bins`,
    })
  }
  broadcast()
  res.json(bin)
})

// Serve the built dashboard so this one process can be the whole deployment.
app.use(express.static(path.join(__dirname, '..', 'dist')))
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return next()
  res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'))
})

setInterval(() => {
  if (store.sweepOffline()) broadcast()
}, OFFLINE_SWEEP_MS)

httpServer.listen(PORT, () => {
  console.log(`BinSight live backend on http://localhost:${PORT}`)
})
