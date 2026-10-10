# BinSight — smart waste monitoring (software MVP)

A web app for IoT fill-level sensor monitoring: dashboard, live map, alerts,
collection route, and per-bin history. Real devices report through the
uplink endpoint. For a hardware-free preview, create a clearly marked
simulated fleet from the dashboard; the app otherwise starts empty.

There are two views on the same data:

- `/` — the operations dashboard (desktop/tablet)
- `/worklist` — a mobile one-handed worklist for custodial crews: bins over
  the attention threshold, worst first, with a one-tap "Mark emptied" button
  and a few seconds of undo. Reachable via "Crew worklist" in the sidebar;
  in-app navigation keeps both views on the same live connection. A tap is
  sent as soon as the page is hidden or left (it doesn't wait out the undo
  window), and a failed save brings the bin back with an error and a retry.
  Bins whose sensors are offline aren't ranked; the list names them instead.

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

Open `.env` and set two secrets. Generate each with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- `BINSIGHT_UPLINK_SECRET` — the shared secret a LoRaWAN network server's
  webhook presents to `/api/uplink`.
- `BINSIGHT_DASHBOARD_SECRET` — the shared password for logging into the
  dashboard itself.

The backend **refuses to start** without either one set — `/api/uplink` takes
readings from the public internet, and the dashboard/WebSocket serve live bin
data, so neither can run unauthenticated.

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

## Map setup (free public map)

The map uses [OpenFreeMap](https://openfreemap.org/) vector tiles from
OpenStreetMap data. No map account or API key is required. Internet access
and a WebGL-capable browser are needed to load the background.

The local style in `src/maps/streetsStyle.js` keeps roads, street names,
building outlines, and house numbers at close zoom where mapped. Business
names, points of interest, transit icons, and generic place dots are omitted;
bin markers remain interactive. City names appear only in the overview.

Keep the OpenFreeMap/OpenMapTiles/OpenStreetMap attribution visible. The
public service has no availability guarantee; reassess hosting before a
large deployment. See the [OpenFreeMap guide](https://openfreemap.org/quick_start/).

## Try a simulated fleet

Start the app with `npm run dev`, log in, click **Simulate bins**, enter how
many demo bins to add (1–50), and click **Create simulations**. The bins appear
around the Yorkdale area with different starting fill levels. They are clearly
labelled Demo and update automatically every minute while the server is
running. They stay saved after a restart. Simulation bins are separate from
registered sensor bins; the timer only updates the former. To remove one,
open its detail panel and use **Remove bin**.

## Register a device and send a reading

**1. Provision the bin.** Use the "Add bin" button in the app (after logging
in — see [Dashboard access](#dashboard-access) below), or from the command
line, log in first to get a session cookie, then reuse it:

```bash
curl -c cookies.txt -X POST http://localhost:8787/api/login \
  -H "Content-Type: application/json" \
  -d '{"password":"<BINSIGHT_DASHBOARD_SECRET from .env>"}'

curl -b cookies.txt -X POST http://localhost:8787/api/bins \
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
| `POST` | `/api/login` | — | Exchange the dashboard password for a session cookie. |
| `POST` | `/api/logout` | — | Clear the session cookie. |
| `GET` | `/api/session` | session | 200 if the session is still valid, 401 if not. The dashboard calls this when its live connection drops, to tell "server down" from "logged out". |
| `GET` | `/api/bins` | session | Fleet snapshot (no history). |
| `GET` | `/api/bins/:id/history?days=30` | session | One bin's readings. Each carries `source`: `uplink` or `collection` (a "Mark emptied" tap), which is what the detail panel counts as pickups. |
| `POST` | `/api/bins` | session | Provision a bin/device. |
| `DELETE` | `/api/bins/:id` | session | De-provision (drops its readings). |
| `POST` | `/api/bins/:id/collect` | session | Mark emptied. |
| `POST` | `/api/uplink` | shared secret | Ingest one sensor reading. |

All `/api` routes are rate-limited (120 req/min/IP; `/api/uplink` is tighter,
30/min/IP, and `/api/login` is 10 attempts/15min/IP), and CORS only allows
the origins in `BINSIGHT_ALLOWED_ORIGINS` (defaults cover `npm run dev` and
`npm run server` unmodified).

WebSocket at `/ws` requires the same session cookie as the REST routes above
— an unauthenticated connection is rejected before the handshake completes,
not accepted and then dropped. Once connected it pushes `{type:'bins', bins}`
once, then `{type:'bin', bin}` per change and `{type:'bin-removed', id}` on
delete. Only the changed bin goes over the wire, not the whole fleet.

### Dashboard access

The dashboard (both `/` and `/worklist`) sits behind a login screen backed by
`BINSIGHT_DASHBOARD_SECRET` — one shared password for the whole team, not
individual named accounts. Logging in sets an httpOnly, `SameSite=Strict`
session cookie (`server/session.js`) that's required by every bin route and
by the WebSocket. Sessions last 12 hours and don't survive a server restart
(the signing key is generated fresh each boot, on purpose — see the comment
at the top of `server/session.js`), so everyone re-logs-in after a deploy.

This is intentionally the simplest mechanism that actually works, not a
per-user system: it stops a stranger on the internet from reading live bin
data or issuing commands, but it does not distinguish *which* team member
did something, and logging out only clears the browser's cookie — a copied
token stays valid until it naturally expires. See `OVERNIGHT_SUMMARY.md` for
what that means if a pilot customer specifically asks about the "5 named
users" language in the pilot agreement template.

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
- `cors` + `express-rate-limit` (origin allowlist, per-route rate limits)
- SQLite via `node:sqlite`, `better-sqlite3` as a fallback
- Recharts (fill-level history charts)
- Leaflet + MapLibre + OpenFreeMap basemap (map view — no API key; see Map setup)

Business rules (status thresholds 50% / 85%, low-battery cutoff, offline
timeout, brand name) live in `src/config.js`. Status derivation lives in
`src/status.js`, which **both** the frontend and `server/store.js` import, so
the two can't disagree about what "full" or "offline" means.

`server/ingest.js` is deliberately transport-agnostic: the HTTP route is one
caller of `receiveUplink()`, and an MQTT subscriber for TTN/ChirpStack can be
added as a second one without duplicating validation, dedup or persistence.

## Known gaps

Honest list of what a production deployment still needs:

- **Dashboard auth is one shared password, not named accounts.** Every
  operator uses the same `BINSIGHT_DASHBOARD_SECRET`; there's no per-user
  identity, no audit trail of who did what, and no way to revoke one
  person's access without changing the password for everyone. Real per-user
  accounts are the next thing to build if that distinction ever matters to a
  customer (see the pilot agreement's "5 named users" language).
- **Logout doesn't revoke a session early.** Session tokens are stateless
  (self-verifying, not looked up server-side), so a copied cookie stays
  valid until its 12h expiry even after the browser that issued it logs out.
- **No `trust proxy` configuration.** If this ever runs behind a reverse
  proxy or load balancer that terminates TLS, `app.set('trust proxy', ...)`
  needs a specific hop count (not `true`) for rate limiting and the
  session cookie's `Secure` flag to see the real client IP/protocol. Not
  configured because no such deployment exists yet — see `server/index.js`.
- **Rejoins are detected by a heuristic, not by the network.** A device that
  rejoins (e.g. after a battery swap) restarts its frame counter. The server
  starts a new join session when the counter drops by more than 10 frames after
  at least 10 minutes of silence (`looksLikeRejoin` in `server/store.js`). A
  device that rejoins after fewer than 10 frames isn't caught, but recovers on
  its own once its counter passes the old value. The exact signal is the
  `session_key_id` in a real TTN uplink — use that once the webhook adapter is
  wired in.
- **No retention policy.** `readings` grows forever. At ~30 uplinks/day/device
  that's fine for a long time, but it's not bounded.
- **Sensor payloads are pre-decoded.** The endpoint expects
  `fillPercentage`/`batteryPercentage`, not raw LoRaWAN base64. Decoding is
  configured in the network server (TTN payload formatters) or would be added
  in `server/ingest.js`.
