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

**Prerequisites:** [Node.js](https://nodejs.org) 22.13 or newer (the
installer also gives you `npm`). Storage is a local SQLite file through Node's
built-in `node:sqlite`, so there's no database server to install.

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
- `BINSIGHT_DASHBOARD_SECRET` — the **supervisor** password: full access to
  the dashboard.
- `BINSIGHT_CREW_SECRET` (optional, recommended) — the **crew** password, for
  the phones collection crews carry. A crew login only gets the worklist: it
  can see bins and mark them emptied, but can't register or delete bins or
  create demo data. Must differ from the supervisor password.

The backend **refuses to start** without the first two set — `/api/uplink`
takes readings from the public internet, and the dashboard/WebSocket serve live
bin data, so neither can run unauthenticated. Use the generator above for all
of them; with `NODE_ENV=production` a secret shorter than 16 characters also
stops it from starting.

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

### Before putting it online (deploy checklist)

1. `NODE_ENV=production` in the host's settings (or `.env`). Turns weak-secret
   warnings into a refusal to start.
2. All three secrets set, each generated with the command above (not typed).
3. **`BINSIGHT_TRUST_PROXY`.** Almost every host (Render, Fly, Railway, a VPS
   with nginx or Caddy) puts a *proxy* in front of your app: a server that
   handles HTTPS and passes visitors on. The app can't detect it, so tell it
   how many there are, usually `1`. If you skip this, every visitor looks like
   the same person to the rate limits, and the login cookie isn't marked
   Secure. The server prints a reminder at startup when it looks like you
   forgot. Running directly on a machine with no proxy? Leave it unset.
4. Serve it over HTTPS only (the host or proxy handles the certificate).
5. Only if the dashboard is opened from a *different* address than the API
   (unusual), add that address to `BINSIGHT_ALLOWED_ORIGINS`. A site using its
   own address works without it.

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
open its detail panel, click **Remove**, then confirm.

Demo bins are off by default when `NODE_ENV=production` (the button is hidden
and the server refuses them), so fake bins can't end up on a real crew's list.
`BINSIGHT_ENABLE_SIMULATION=true` turns them back on, e.g. for a sales demo
server.

## The website and live demo

`ad-website/` is the public website: the landing page for your domain. Its
**live demo** is this app itself, built with `--mode demo`. In that build the
data layer (`src/dataSource.js`) is swapped for an in-browser simulation
(`src/demo/`), so the real dashboard and crew worklist run on a simulated fleet
with no server, no password and no database. A visitor's taps never leave
their browser. The dashboard and phone frames on the page share one simulation
(a `SharedWorker`), so "Mark emptied" on the phone updates the dashboard like
the real WebSocket does. The demo is published at `/demo/`.

```bash
npm install --prefix ad-website   # one-time: the website's own dependencies
npm run site                      # builds the demo, previews the site at http://localhost:5174
npm run demo                      # just the demo, with live reload: http://localhost:5173/demo/
npm run site:dashboard            # the site + your real dashboard and server, linked (below)
```

**Trying the real dashboard from the site.** `npm run site:dashboard` starts
the website, the dashboard (http://localhost:5173) and the server together,
and adds **Sign in** to the site's menu and footer, pointing at that
dashboard. Click it, log in with your supervisor password from `.env`, and
use **Simulate bins** to fill it with demo bins (these are saved in your
database; delete them like any other bin). Stop `npm run dev` first: this
runs it for you. Only the local preview links to localhost; a published
build uses `appUrl` below.

Previewing needs none of the settings below: `npm run site` works with them
left blank (it fills in placeholders and says so in the terminal).

**Before publishing**, fill in `ad-website/site.config.js`:

- `url`: your domain, e.g. `'https://binsight.ca'` (for search engines and
  link previews)
- `email`: where pilot requests go (the form opens the visitor's email app,
  addressed there)
- `appUrl` (optional): where your real dashboard lives, e.g.
  `'https://app.binsight.ca'`; adds "Sign in" to the menu

`npm run build:site` refuses to build until `url` and `email` are set, so the
site can't go live with a form that sends nowhere. It writes the finished site,
demo included, to `ad-website/dist/`.

### Putting it on your domain

The website is plain static files, so any static host works. Netlify and
Cloudflare Pages are free for this and give you HTTPS automatically:

1. Create a site from this GitHub repo with:
   - **Build command:** `npm ci && npm ci --prefix ad-website && npm run build:site`
   - **Publish directory:** `ad-website/dist`
   - **Environment variable:** `NODE_VERSION` = `22`
2. In the host's **Domains** settings, add your domain (and `www.` if you
   want it), then add the DNS records it shows you at the registrar where you
   bought the domain. HTTPS turns on by itself once DNS has updated, usually
   within an hour.
3. Every push to `main` then rebuilds and republishes the site.

The dashboard (`npm run server`) is a separate thing to host. It needs a
server that runs Node (see the deploy checklist above), usually on a
subdomain such as `app.yourdomain`. Put that address in `appUrl`.

**Screenshots** on the page are taken from the demo, so they always show the
real app. After changing how the dashboard looks, run `npm run site:screenshots`
(uses your Edge or Chrome) and commit the new images in `ad-website/src/assets/`.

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

**No LoRaWAN gateway yet?** If your prototype boards have WiFi (most LoRa dev
boards do), they can post to that endpoint directly over the local network for
early bring-up.

### Connecting The Things Network

`POST /api/uplink` also accepts The Things Network's (The Things Stack v3)
webhook format as-is, so no extra software sits in between. In the TTN console:

1. **Register the bin first** in BinSight, with its **Sensor ID** set to the
   TTN end device ID (e.g. `bin-07`) or the DevEUI printed on the sensor (e.g.
   `70B3D57ED0051234`). Either works.
2. **Add a payload formatter** (your application → Payload formatters → Uplink
   → Custom JavaScript). It turns the sensor's raw bytes into the fields
   BinSight reads. The byte layout comes from your sensor's datasheet; this is
   an example shape only:

   ```js
   function decodeUplink(input) {
     // EXAMPLE: byte 0 = fill level %, byte 1 = battery %. Replace with
     // your sensor's actual layout (many report a distance in mm instead,
     // which you'd convert using the bin's depth).
     return {
       data: {
         fillPercentage: input.bytes[0],
         batteryPercentage: input.bytes[1],
       },
     }
   }
   ```

3. **Add a webhook** (Integrations → Webhooks → Add webhook → Custom webhook):
   format **JSON**, base URL your server (e.g. `https://bins.example.com`),
   an additional header `X-Uplink-Secret` set to `BINSIGHT_UPLINK_SECRET`, and
   only **Uplink message** enabled, with path `/api/uplink`.

TTN's frame counter and retries are handled the same way as above. A message
BinSight can't use (sensor not registered yet, no formatter, a field that isn't
a number) is answered `202 ignored` with the reason, and logged on the server.
That's deliberate: TTN pauses a webhook that keeps getting errors, which would
stop every sensor's readings over one misconfigured device. So if a bin isn't
updating, check the server log for `[uplink:ttn] … ignored`. "Simulate uplink"
in the TTN console works for testing.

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
| `POST` | `/api/login` | — | Exchange a password for a session cookie. Returns the `role` (`supervisor` or `crew`). |
| `POST` | `/api/logout` | — | End the session: the cookie stops working server-side and its live connection closes. |
| `GET` | `/api/session` | any session | 200 with the `role` if the session is still valid, 401 if not. The dashboard calls this on load and when its live connection drops, to tell "server down" from "logged out". |
| `GET` | `/api/bins` | any session | Fleet snapshot (no history). |
| `GET` | `/api/bins/:id/history?days=30` | any session | One bin's history: `{ points, readings, collections, complete }`. Each point carries `source`: `uplink` or `collection` (a "Mark emptied" tap). Over 5,000 readings, `points` is thinned to the fullest reading per time slot (every pickup kept) and `complete` is false; `readings`/`collections` always count everything. `&full=1` returns every reading (up to 100,000), for export. |
| `POST` | `/api/bins` | supervisor | Provision a bin/device. Name ≤ 100 chars, address ≤ 200, deviceId ≤ 128, numeric lat/lng required. |
| `DELETE` | `/api/bins/:id` | supervisor | De-provision (drops its readings). 404 for an unknown id. |
| `POST` | `/api/simulations` | supervisor | Create demo bins. |
| `POST` | `/api/bins/:id/collect` | any session | Mark emptied. Repeating it with no sensor reading in between is a no-op, so retries and double taps count as one pickup. |
| `POST` | `/api/uplink` | shared secret | Ingest one sensor reading: BinSight's own body, or a The Things Network webhook (see above). |

Rate limits are per client IP: 120 req/min for the dashboard API; for
`/api/uplink`, 600/min for requests with the right secret and 20/min for
requests without it (so junk can't use up a real sensor's allowance); 10
*failed* logins per 15 min for `/api/login`. CORS allows the site itself plus
the origins in `BINSIGHT_ALLOWED_ORIGINS` (defaults cover `npm run dev`).

WebSocket at `/ws` requires the same session cookie as the REST routes above
and an allowed Origin — anything else is rejected before the handshake
completes, not accepted and then dropped. The server closes the socket (code
4401) when its session expires or logs out, and drops connections that stop
answering pings. Once connected it pushes `{type:'bins', bins}` once, then
`{type:'bin', bin}` per change and `{type:'bin-removed', id}` on delete. Only
the changed bin goes over the wire, not the whole fleet.

### Dashboard access

Both views (`/` and `/worklist`) sit behind a login screen. There are two
passwords, one per role, not individual named accounts:

- **Supervisor** (`BINSIGHT_DASHBOARD_SECRET`): everything.
- **Crew** (`BINSIGHT_CREW_SECRET`, optional): the worklist only. The server
  refuses supervisor actions from a crew session (403), whatever the page does.

Logging in sets an httpOnly, `SameSite=Strict` session cookie
(`server/session.js`), Secure over HTTPS, that's required by every bin route
and by the WebSocket. Sessions last 12 hours (`BINSIGHT_SESSION_TTL_MS` to
change), end immediately on Log out, and don't survive a server restart (the
signing key is generated fresh each boot, on purpose — see the comment at the
top of `server/session.js`), so everyone re-logs-in after a deploy. Every
response also carries a Content-Security-Policy and refuses to be framed.

This still isn't a per-user system: it stops a stranger on the internet from
reading live bin data or issuing commands and keeps crew phones from doing
supervisor things, but it does not record *which* person did something. See
`OVERNIGHT_SUMMARY.md` for what that means if a pilot customer specifically
asks about the "5 named users" language in the pilot agreement template.

## Storage

SQLite (WAL mode) at `data/binsight.db`, override with `BINSIGHT_DB`. Two
tables: a mutable `bins` registry holding current state, and an **append-only**
`readings` log that every history chart is a query over. Readings are never
rewritten, so a restart keeps the fleet and its full history.

To wipe and start over, stop the server and delete `data/binsight.db` (plus
its `-wal` / `-shm` sidecars).

**Retention.** Readings are kept forever by default. Set
`BINSIGHT_RETENTION_DAYS` (30 or more, the chart's longest range) to delete
older ones once a day. Bins and their current state are never deleted by this.

**Backups.** `npm run backup` writes a consistent copy to `data/backups/`
(safe while the server is running) and keeps the newest 14
(`BINSIGHT_BACKUP_DIR`, `BINSIGHT_BACKUP_KEEP`). Schedule it daily, and copy
that folder somewhere other than this machine: a backup on the same disk
doesn't survive the disk. To restore, stop the server and copy a backup over
`data/binsight.db` (deleting the `-wal` / `-shm` files).

## Tests

`npm test` runs the server test suite (Node's built-in runner): ingest and
frame-counter rules, The Things Network format, pickup counting, history
summaries, retention, input validation, and end-to-end checks against a real
server process — logins and roles, logout, session expiry, WebSocket origin
checks, rate limits, security headers, and a 404 (not the app's page) for a
file that isn't there.

`npm run test:e2e` builds the app and walks through it in your installed Edge
or Chrome (headless), as a supervisor on a desktop and a crew member on a
phone: login, counts, undo, the map, dialogs and keyboard use, removing a bin,
roles, logout, and what the crew sees when the server drops. It prints where
it saved screenshots. Set `BINSIGHT_E2E_BROWSER` to a browser's path to use a
different one.

`npm run test:site` builds the website into a temporary folder with test
settings and checks it in the same browser, at desktop and phone sizes:
- the build refuses missing settings;
- tags, robots.txt and sitemap carry the domain;
- the demo loads only when it's scrolled near, and a tap on the phone reaches
  the dashboard;
- the full-screen demo: map, history, Reset (also with a bin open), and a map
  that fails to download showing a message instead of a blank page;
- the price calculator, the pilot form and the email it writes;
- the 404 page;
- nothing scrolls sideways or stays hidden, including with reduced motion or
  JavaScript off;
- no console errors.

These use throwaway secrets and databases, never your `.env` or data.

## Stack

- React 18 + Vite 7 (frontend)
- Express + `ws` (backend: REST, WebSocket push)
- `cors` + `express-rate-limit` (origin allowlist, per-route rate limits)
- SQLite via `node:sqlite`
- Recharts (fill-level history charts)
- Leaflet + MapLibre + OpenFreeMap basemap (map view — no API key; see Map setup)
- Website (`ad-website/`): plain HTML, CSS and a little JavaScript, built with
  Vite; self-hosted fonts (Host Grotesk, IBM Plex Mono); photos from Unsplash
  (credited in the footer and in `ad-website/src/assets/photos/CREDITS.md`);
  no tracking. The hero's board and the calendars are rendered at build time
  (from `src/demo/simulation.js` and `ad-website/build/calendar.js`), and the
  board then joins the demo's simulation live. Motion with GSAP (ScrollTrigger,
  SplitText) in `ad-website/src/motion.js`: off with reduced motion, and the
  page shows in full without it.

Business rules (status thresholds 50% / 85%, low-battery cutoff, offline
timeout, brand name) live in `src/config.js`. Status derivation lives in
`src/status.js`, which **both** the frontend and `server/store.js` import, so
the two can't disagree about what "full" or "offline" means.

`server/ingest.js` is deliberately transport-agnostic: the HTTP route is one
caller of `receiveUplink()` (with `server/ttn.js` translating TTN's envelope),
and an MQTT subscriber for TTN/ChirpStack can be added as another without
duplicating validation, dedup or persistence.

## Known gaps

Honest list of what a production deployment still needs:

- **Two shared passwords (supervisor, crew), not named accounts.** There's no
  per-user identity, no audit trail of who did what, and no way to revoke one
  person's access without changing that role's password. Real per-user
  accounts are the next thing to build if that distinction ever matters to a
  customer (see the pilot agreement's "5 named users" language).
- **Proxy settings are manual.** Behind a hosting proxy, `BINSIGHT_TRUST_PROXY`
  has to be set (see the deploy checklist) for rate limits and the Secure
  cookie to work as intended.
- **Rejoins are detected by a heuristic, not by the network.** A device that
  rejoins (e.g. after a battery swap) restarts its frame counter. The server
  starts a new join session when the counter drops by more than 10 frames after
  at least 10 minutes of silence (`looksLikeRejoin` in `server/store.js`). A
  device that rejoins after fewer than 10 frames isn't caught, but recovers on
  its own once its counter passes the old value. TTN uplinks carry the exact
  signal (`uplink_message.session_key_id` changes on every join); using it is
  a possible refinement.
- **One noisy reading can flip a bin's status.** There's no smoothing or
  hysteresis, so an ultrasonic sensor that briefly reads a lid or a passer-by
  can mark a bin full (and back). Worth adding once real sensor data shows how
  noisy the hardware is.
- **No notifications.** Alerts only show in the dashboard; nothing emails or
  texts anyone when a bin fills or a sensor dies.
- **Sensor payloads are decoded upstream.** BinSight reads
  `fillPercentage`/`batteryPercentage`, not raw radio bytes. With TTN that's a
  payload formatter (see Connecting The Things Network), written once per
  sensor model from its datasheet. ChirpStack's webhook format isn't
  translated yet; it can post BinSight's own format through a codec, or get an
  adapter like `server/ttn.js`.
