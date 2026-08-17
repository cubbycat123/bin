# BinSight — smart waste monitoring (software MVP)

A web app for IoT fill-level sensor monitoring: dashboard, live map, alerts,
collection route, and per-bin history — driven entirely by real sensor
uplinks. There is no demo mode and no fake data: the app starts empty and
fills in as devices report.

There are two views on the same data:

- `/` — the operations dashboard (desktop/tablet)
- `/worklist` — a mobile one-handed worklist for custodial crews: bins over
  the attention threshold, worst first, with a one-tap "Mark emptied" button
  and a few seconds of undo. Reachable via "Crew worklist" in the sidebar;
  in-app navigation keeps both views on the same live connection.

## How data gets in

```
trashcan sensor --LoRaWAN radio--> gateway ("router") --Internet-->
  LoRaWAN network server (TTN / ChirpStack / etc.) --HTTP webhook-->
  POST /api/uplink (server/index.js) --SQLite--> --WebSocket--> every open tab
```

Everything from `POST /api/uplink` rightwards exists and works today. A
reading is written to disk before it's pushed to any dashboard, so a crash
loses a notification at worst, never a measurement.

## Run it

**Prerequisites:** [Node.js](https://nodejs.org) 22.5 or newer (the installer
also gives you `npm`). 22.5 is where `node:sqlite` arrived — on anything older,
`npm install better-sqlite3` and the backend will use that instead. No
database server to install either way; storage is a local SQLite file.

Get the code — either clone it:

```bash
git clone https://github.com/cubbycat123/bin.git binsight
cd binsight
```

or use GitHub's "Code" → "Download ZIP" button and extract it, then open a
terminal in that folder (on Windows: open the folder in File Explorer, type
`powershell` in the address bar, press Enter; on Mac: open Terminal, type
`cd ` with a trailing space, then drag the folder in).

Then, from inside the project folder:

```bash
npm install                  # one-time setup — installs dependencies
cp .env.example .env         # Windows PowerShell: copy .env.example .env
```

Open `.env` and set an uplink secret. Generate one with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The backend **refuses to start** without `BINSIGHT_UPLINK_SECRET` — `/api/uplink`
takes readings from the public internet and must not run unauthenticated.

```bash
npm run dev                  # starts the backend AND the web dev server
```

Open **http://localhost:5173**. `Ctrl+C` in the terminal stops both.

The dashboard will be empty, with instructions on screen — nothing is
monitored until you register a device. That's the next section.

For a production build:

```bash
npm run build     # outputs to dist/
npm run server    # serves that build and the API from one process, on :8787
```

These commands are identical on Windows, Mac, and Linux — the only
platform-specific part is opening a terminal *in* the project folder (see
above).

## Register a device and send a reading

**1. Provision the bin.** Use the "Add bin" button in the app, or:

```bash
curl -X POST http://localhost:8787/api/bins \
  -H "Content-Type: application/json" \
  -d '{"name":"Prototype 1","address":"100 Queen St W","deviceId":"SN-2601","lat":43.6525,"lng":-79.3835}'
```

A device may only report once its `deviceId` is registered — same as a real
fleet, where a sensor's serial is provisioned before the network will accept
it. `lat`/`lng` are required; a bin with no location is useless on the map.

**2. Send an uplink.** This is the exact request a LoRaWAN network server's
webhook will make later:

```bash
curl -X POST http://localhost:8787/api/uplink \
  -H "Content-Type: application/json" \
  -H "X-Uplink-Secret: <the secret from .env>" \
  -d '{"deviceId":"SN-2601","fillPercentage":42,"batteryPercentage":91,"fCnt":1}'
```

The bin appears on the dashboard immediately — no refresh.

**3. Or use the stand-in sensor.** `server/simulate-uplink.js` posts to that
same endpoint on a timer, with the same header, an incrementing frame counter
and a device-side timestamp. It's how you exercise the real ingest path
without hardware:

```bash
node server/simulate-uplink.js SN-2601 --watch              # hourly, realistic
node server/simulate-uplink.js SN-2601 --watch --every=5s   # compressed, for testing
```

It defaults to one uplink per hour because that's what the radio budget
allows: EU868 caps a device at a 1% duty cycle, and The Things Network's fair
use policy works out to roughly 20–30 uplinks per device per day. `--every=`
compresses that when you're watching the screen and don't want to wait.

**No LoRaWAN gateway yet?** `POST /api/uplink` is the same endpoint a real
network server's webhook will call — configure the secret as a custom header
on the webhook integration and nothing on this end changes. In the meantime,
if your prototype boards have WiFi (most LoRa dev boards do), they can hit
that endpoint directly over the local network for early bring-up.

### Uplink payload

| Field | Required | Notes |
| --- | --- | --- |
| `deviceId` | yes | Must already be registered. |
| `fillPercentage` | one of these two | 0–100, clamped. |
| `batteryPercentage` | one of these two | 0–100, clamped. |
| `fCnt` | recommended | LoRaWAN frame counter. Enables dedup and loss detection. |
| `deviceTime` | recommended | When the device took the reading — epoch ms/s or RFC3339. |
| `lat`, `lng` | no | For devices that report their own position. |

`fCnt` is what makes ingest idempotent: network servers retry webhooks they
didn't get a 2xx for, and without a frame counter each retry writes another
history row. A repeated `(deviceId, fCnt)` pair is ignored, and a jump in the
sequence is logged — 41 → 45 means three readings were lost in transit, which
is the only loss signal an unacknowledged Class A uplink gives you.

## API

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/bins` | — | Fleet snapshot (no history). |
| `GET` | `/api/bins/:id/history?days=30` | — | One bin's readings. |
| `POST` | `/api/bins` | — | Provision a bin/device. |
| `DELETE` | `/api/bins/:id` | — | De-provision (drops its readings). |
| `POST` | `/api/bins/:id/collect` | — | Mark emptied. |
| `POST` | `/api/uplink` | shared secret | Ingest one sensor reading. |

WebSocket at `/ws` pushes `{type:'bins', bins}` once on connect, then
`{type:'bin', bin}` per change and `{type:'bin-removed', id}` on delete.
Only the changed bin goes over the wire, not the whole fleet.

## Storage

SQLite (WAL mode) at `data/binsight.db`, override with `BINSIGHT_DB`. Two
tables: a mutable `bins` registry holding current state, and an **append-only**
`readings` log that every history chart is a query over. Readings are never
rewritten, so a restart keeps the fleet and its full history.

To wipe and start over, stop the server and delete `data/binsight.db` (plus
its `-wal` / `-shm` sidecars).

## Stack

- React 18 + Vite (frontend)
- Express + `ws` (backend: REST, WebSocket push)
- SQLite via `node:sqlite`, `better-sqlite3` as a fallback
- Recharts (fill-level history charts)
- Leaflet + CARTO basemap (map view — free tiles, no API key)

Business rules (status thresholds 50% / 85%, low-battery cutoff, offline
timeout, brand name) live in `src/config.js`. Status derivation lives in
`src/status.js`, which **both** the frontend and `server/store.js` import, so
the two can't disagree about what "full" or "offline" means.

`server/ingest.js` is deliberately transport-agnostic: the HTTP route is one
caller of `receiveUplink()`, and an MQTT subscriber for TTN/ChirpStack can be
added as a second one without duplicating validation, dedup or persistence.

## Known gaps

Honest list of what a production deployment still needs:

- **Only `/api/uplink` is authenticated.** Provisioning, deletion and the
  dashboard itself are open to anyone who can reach the port. Fine on
  localhost or behind a VPN; not fine on a public address. Operator auth is
  the next thing to build.
- **`fCnt` dedup doesn't handle rejoins.** A device that rejoins the network
  restarts its frame counter at 0 and would collide with its own stored
  readings. Fix is a per-device session counter — see the note in
  `server/db.js`.
- **No retention policy.** `readings` grows forever. At ~30 uplinks/day/device
  that's fine for a long time, but it's not bounded.
- **Sensor payloads are pre-decoded.** The endpoint expects
  `fillPercentage`/`batteryPercentage`, not raw LoRaWAN base64. Decoding is
  configured in the network server (TTN payload formatters) or would be added
  in `server/ingest.js`.
