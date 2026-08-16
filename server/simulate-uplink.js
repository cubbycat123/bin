// Stand-in for a real sensor uplink — use this to prove the live path works
// before a LoRaWAN gateway exists. It POSTs to the exact same /api/uplink
// endpoint a real network server webhook will hit later.
//
// Usage:
//   node server/simulate-uplink.js SN-2601                  # one reading
//   node server/simulate-uplink.js SN-2601 --watch          # one every 5s
//   node server/simulate-uplink.js SN-2601 --watch --every=2000
//
// The deviceId must already be registered — either through the "Add bin"
// button in the app, or with:
//   curl -X POST http://localhost:8787/api/bins \
//     -H "Content-Type: application/json" \
//     -d '{"name":"Test bin","deviceId":"SN-2601","lat":43.6525,"lng":-79.3835}'

const BASE_URL = process.env.BINSIGHT_API ?? 'http://localhost:8787'

const [deviceId, ...flags] = process.argv.slice(2)
if (!deviceId) {
  console.error('Usage: node server/simulate-uplink.js <deviceId> [--watch] [--every=ms]')
  process.exit(1)
}
const watch = flags.includes('--watch')
const every = Number(flags.find((f) => f.startsWith('--every='))?.split('=')[1]) || 5000

let fill = Math.random() * 20

async function sendUplink() {
  fill = Math.min(100, fill + Math.random() * 8)
  const battery = Math.max(0, 100 - fill / 3)
  const body = { deviceId, fillPercentage: Number(fill.toFixed(1)), batteryPercentage: Number(battery.toFixed(1)) }

  const res = await fetch(`${BASE_URL}/api/uplink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  const stamp = new Date().toLocaleTimeString()
  if (!res.ok) {
    console.error(`[${stamp}] uplink rejected (${res.status}):`, await res.text())
    return
  }
  console.log(`[${stamp}] ${deviceId} -> fill ${body.fillPercentage}%, battery ${body.batteryPercentage}%`)
  if (fill >= 100) fill = Math.random() * 10 // pretend it got collected
}

sendUplink()
if (watch) setInterval(sendUplink, every)
