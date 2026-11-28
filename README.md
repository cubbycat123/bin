# Binlet

**Fill-level sensors and a crew worklist for facility waste bins.**

A retrofit LoRaWAN sensor under each bin's lid reports how full it is every
30 minutes. Binlet turns those readings into one list, fullest first, so
custodial crews empty the bins that are actually full instead of walking a
fixed round past every one. Built for campuses, malls, venues and hospitals.

[Run it](#run-it) · [The website and live demo](#the-website-and-live-demo) · [Security](SECURITY.md) · [Unit economics](Financials/unit-economics.md) · [Competitor research](Competitors/competitor-analysis.md)

![The Binlet supervisor dashboard: every bin with its fill level, battery and last signal](ad-website/src/assets/dashboard-1280.webp)

## At a glance

| | |
| --- | --- |
| **Stage** | Pre-seed, pre-revenue. Working software and an early hardware prototype; no paying customers yet. |
| **Product** | Supervisor dashboard (live map, alerts, suggested routes, per-bin history and CSV export), a one-handed crew worklist for phones, The Things Network integration, Google sign-in with roles. |
| **Hardware** | BL-100 sensor node: LoRaWAN radio, ultrasonic probe, 3.6 V lithium cell, gasketed enclosure; production parts sourced and priced in [Financials/unit-economics.md](Financials/unit-economics.md). Prototype stage: the working prototype runs on a Heltec WiFi LoRa 32 V3 board with a VL53L0X laser distance sensor for now. |
| **Business model** | $100 per sensor once, plus $10 per sensor per month. Free 30-day pilots. |
| **Competition** | Bigbelly (replaces the bin, ≈ $4,000 a unit), Sensoneo, Enevo: all quote-based. Sourced in [Competitors/competitor-analysis.md](Competitors/competitor-analysis.md). |
| **Engineering** | 61 automated server tests, headless-browser walkthroughs, CI and dependency audits on every push. See [SECURITY.md](SECURITY.md). |

The public website (`ad-website/`) has a full company overview for investors
at `/investors/`, next to the product page and the live demo.

## About the founder

Binlet is built by **Tony**, a Grade 12 student in Vaughan, Ontario
(graduating June 2027), working solo since August 2026: the sensor prototype
and enclosure, the server, the dashboard, the crew app and the website. Before
Binlet, Tony worked as a web development and AI automation intern at two local
businesses (summer 2026), and co-founded the chess and programming clubs at
school.

Pilot sites, advisors with hardware or facilities experience, and early-stage
investors are all welcome to get in touch through the website's contact link.

## The app

A web app for IoT fill-level sensor monitoring: dashboard, live map, alerts,
collection route, and per-bin history. Real devices report through the
uplink endpoint. For a hardware-free preview, create a clearly marked
simulated fleet from the dashboard; the app otherwise starts empty.

Every screen is its own page, with its own address: a click goes to a new
page, Back and Forward work, a reload stays put, and any page can be
bookmarked, opened in a new tab or sent as a link.

| Address | Page |
| --- | --- |
| `/` | the operations dashboard (desktop/tablet). Its filter and sort are in the address too: `/?status=full&sort=name` |
| `/map` | live map. `/map?bin=bin-3` opens on one bin (what "Locate" and "Show on map" link to) |
| `/alerts` | what needs attention |
| `/route` | today's suggested route. `/route?order=distance` for shortest path |
| `/bins/bin-3` | one bin's own page: readings, history chart, details, and its actions. `?days=30` for the month |
| `/worklist` | the crew's mobile worklist (below) |

Anything else shows "page not found" inside the app. Changing page never
reloads the document, so all pages share one live connection and one copy of
the bins. In the website's demo (static files) the same paths live after a
`#`: `/demo/#/map`.

`/worklist` is a mobile one-handed worklist for custodial crews: bins over
the attention threshold, worst first, with a one-tap "Mark emptied" button
and a few seconds of undo. Reachable via "Crew worklist" in the sidebar. A
tap is sent as soon as the page is hidden or left (it doesn't wait out the
undo window), and a failed save brings the bin back with an error and a retry.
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
git clone https://github.com/cubbycat123/bin.git binlet
cd binlet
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

Open `.env` and set the secrets. Generate each with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- `BINSIGHT_UPLINK_SECRET` — the shared secret a LoRaWAN network server's
  webhook presents to `/api/uplink`.
- `BINSIGHT_DASHBOARD_SECRET` — the **supervisor** password: full access to
  the dashboard. Optional once [Google sign-in](#sign-in-with-google) is set
  up with at least one supervisor.
- `BINSIGHT_CREW_SECRET` (optional) — the **crew** password, for the phones
  collection crews carry. A crew login only gets the worklist: it can see
  bins and mark them emptied, but can't register or delete bins or create
  demo data. Must differ from the supervisor password.

The settings keep the `BINSIGHT_` prefix, and the database its
`data/binsight.db` file name, from the app's earlier name, so `.env` files and
data from before the rename keep working.

The backend **refuses to start** without the uplink secret, or without any way
to sign in as a supervisor (the password, or Google) — `/api/uplink` takes
readings from the public internet, and the dashboard/WebSocket serve live bin
data, so neither can run unauthenticated. Use the generator above for all of
them; with `NODE_ENV=production` a secret shorter than 16 characters also
stops it from starting.

```bash
npm run dev                  # starts the backend AND the web dev server
```

Open **http://localhost:5173**. `Ctrl+C` in the terminal stops both.

Sign in with the supervisor password (or Google, once it's
[set up](#sign-in-with-google)). The dashboard will be empty, with instructions on screen — nothing is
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
   own address works without it. (The local `npm run dev` addresses are only
   trusted outside production.)
6. Using Google sign-in? Set `BINSIGHT_PUBLIC_URL` to the address people open
   (e.g. `https://app.binlet.ca`), and add
   `https://app.binlet.ca/api/auth/google/callback` as a redirect URI in the
   Google Cloud console. Production refuses to start without it.

## Sign in with Google

People can sign in with their own Google account (a Gmail address, or a
Google Workspace account at work) instead of a shared password. Each person is
then named: the sidebar says who is signed in, and the server log records who
emptied, added or removed which bin. Only the accounts you list get in.

It's built the way Google recommends for a web app with its own server
(OpenID Connect, authorization code flow, run on the server): the browser goes
to Google's account chooser and comes back with a one-time code, which the
server trades with Google directly for the person's identity. Checked on every
sign-in: a fresh `state` (so nobody can finish a sign-in someone else
started), PKCE (so an intercepted code is useless), a `nonce`, Google's
signature on the ID token (RS256 only, against Google's published keys), its
issuer, audience and expiry, and a verified email address. No Google script
runs in the page and no Google token reaches the browser; the page only gets
Binlet's own httpOnly session cookie. No extra npm packages.

**Set it up (about ten minutes):**

1. Go to [console.cloud.google.com](https://console.cloud.google.com), create
   a project (any name, e.g. "Binlet").
2. **APIs & Services → OAuth consent screen** (called "Google Auth Platform"
   in newer consoles): app name "Binlet", your support email. Audience:
   **Internal** if everyone is in your Google Workspace, otherwise
   **External**. The only scopes needed are `openid`, `email` and `profile`,
   which Google doesn't need to review. While an External app is in
   "Testing", only the test users you add there can sign in; press
   **Publish app** when you're ready for everyone on your lists.
3. **Credentials → Create credentials → OAuth client ID**, type **Web
   application**. Under **Authorized redirect URIs** add
   `http://localhost:5173/api/auth/google/callback` (for `npm run dev`) and
   your real one, e.g. `https://app.binlet.ca/api/auth/google/callback`.
4. Copy the client ID and secret into `.env`, and list who may sign in:

   ```bash
   BINSIGHT_GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
   BINSIGHT_GOOGLE_CLIENT_SECRET=GOCSPX-...
   BINSIGHT_GOOGLE_SUPERVISORS=you@gmail.com, manager@yourcity.ca
   BINSIGHT_GOOGLE_CREW=@yourcity.ca, driver.one@gmail.com
   BINSIGHT_PUBLIC_URL=https://app.binlet.ca   # required in production
   ```

   Entries are email addresses, or `@domain` for everyone in that Google
   Workspace (checked against Google's `hd` claim, not the email's ending:
   anyone can make a personal Google account with any email address).
   Someone on both lists is a supervisor. Gmail addresses match with or
   without dots.
5. Restart the server. The login screen shows **Continue with Google**, with
   the password form underneath while a password is still set. Remove
   `BINSIGHT_DASHBOARD_SECRET` and `BINSIGHT_CREW_SECRET` to make Google the
   only way in.

Taking someone's access away: remove them from the list and restart the
server (a restart also ends every session, see below). The server refuses to
start with half the settings, an entry that isn't an address, or nobody on
either list, rather than leaving someone locked out to find it.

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

- `url`: your domain, e.g. `'https://binlet.ca'` (for search engines and
  link previews)
- `email`: where pilot requests go (the form opens the visitor's email app,
  addressed there)
- `appUrl` (optional): where your real dashboard lives, e.g.
  `'https://app.binlet.ca'`; adds "Sign in" to the menu
- `repoUrl`: the public source code. The investors page (`/investors/`,
  from `ad-website/investors/index.html`) links to it and to the research
  files in it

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

The build also writes `ad-website/dist/_headers`, which both hosts apply on
their own: a Content-Security-Policy (scripts only from the site itself, the
one inline script allowed by its hash), no framing by other sites, `nosniff`,
HSTS and a strict referrer policy. It's worked out from the built pages, so
editing them can't leave the policy out of date. (GitHub Pages can't send
headers; use Netlify or Cloudflare Pages.)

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

1. **Register the bin first** in Binlet, with its **Sensor ID** set to the
   TTN end device ID (e.g. `bin-07`) or the DevEUI printed on the sensor (e.g.
   `70B3D57ED0051234`). Either works.
2. **Add a payload formatter** (your application → Payload formatters → Uplink
   → Custom JavaScript). It turns the sensor's raw bytes into the fields
   Binlet reads. The byte layout comes from your sensor's datasheet; this is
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
Binlet can't use (sensor not registered yet, no formatter, a field that isn't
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
| `GET` | `/api/auth/methods` | — | `{ google, password }`: which sign-in methods the login screen should offer. |
| `GET` | `/api/auth/google?returnTo=/map` | — | Starts a Google sign-in (redirects to Google). `returnTo` must be a page of this app; anything else means the dashboard. |
| `GET` | `/api/auth/google/callback` | — | Where Google sends the browser back. Sets the session cookie and redirects to `returnTo`, or back with `?auth_error=` (`cancelled`, `not-allowed`, `unverified`, `expired`, `failed`, `rate-limited`, `unavailable`). |
| `POST` | `/api/login` | — | Exchange a password for a session cookie. Returns the `role` (`supervisor` or `crew`). 404 when no password is configured (Google only). |
| `POST` | `/api/logout` | — | End the session: the cookie stops working server-side and its live connection closes. |
| `GET` | `/api/session` | any session | 200 with the `role` and `user` (`{ email, name }` for a Google sign-in, else `null`) if the session is still valid, 401 if not. The dashboard calls this on load and when its live connection drops, to tell "server down" from "logged out". |
| `GET` | `/api/bins` | any session | Fleet snapshot (no history). |
| `GET` | `/api/bins/:id/history?days=30` | any session | One bin's history: `{ points, readings, collections, complete }`. Each point carries `source`: `uplink` or `collection` (a "Mark emptied" tap). Over 5,000 readings, `points` is thinned to the fullest reading per time slot (every pickup kept) and `complete` is false; `readings`/`collections` always count everything. `&full=1` returns every reading (up to 100,000), for export. |
| `POST` | `/api/bins` | supervisor | Provision a bin/device. Name ≤ 100 chars, address ≤ 200, deviceId ≤ 128, numeric lat/lng required. |
| `DELETE` | `/api/bins/:id` | supervisor | De-provision (drops its readings). 404 for an unknown id. |
| `POST` | `/api/simulations` | supervisor | Create demo bins. |
| `POST` | `/api/bins/:id/collect` | any session | Mark emptied. Repeating it with no sensor reading in between is a no-op, so retries and double taps count as one pickup. |
| `POST` | `/api/uplink` | shared secret | Ingest one sensor reading: Binlet's own body, or a The Things Network webhook (see above). |

Rate limits are per client IP: 120 req/min for the dashboard API; for
`/api/uplink`, 600/min for requests with the right secret and 20/min for
requests without it (so junk can't use up a real sensor's allowance); 10
*failed* logins per 15 min for `/api/login` (and each wrong password is
answered a moment late, so they can't be fired off in parallel); 100 requests
per 10 min for the Google sign-in routes (two per sign-in, so a depot of fifty
fits); 20 open live connections per session. A 429 carries `Retry-After`, and
the app says how long to wait. CORS allows the site itself plus the origins
in `BINSIGHT_ALLOWED_ORIGINS` (outside production, the defaults cover
`npm run dev`).

Request hygiene: bodies are JSON only (anything else is a 415, which also
blocks cross-site form posts), at most 64 KB (413), and must arrive within 30
seconds; unknown `/api` routes are a JSON 404; API responses are `no-store`;
an unexpected error is logged on the server and answered with a bare
`internal error`, never a stack trace. Names, addresses and sensor IDs with
control characters or invisible direction marks are refused, as are sensor
IDs with spaces.

WebSocket at `/ws` requires the same session cookie as the REST routes above
and an allowed Origin — anything else is rejected before the handshake
completes, not accepted and then dropped. The server closes the socket (code
4401) when its session expires or logs out, and drops connections that stop
answering pings. Once connected it pushes `{type:'bins', bins}` once, then
`{type:'bin', bin}` per change and `{type:'bin-removed', id}` on delete. Only
the changed bin goes over the wire, not the whole fleet.

### Dashboard access

Every page sits behind the sign-in screen, and a link to a page opened while
signed out comes back to that page after signing in. Two roles:

- **Supervisor**: everything.
- **Crew**: the worklist only. The server refuses supervisor actions from a
  crew session (403), whatever the page does.

Two ways in, either or both:

- **Google** ([above](#sign-in-with-google)): one person per account, role
  from `BINSIGHT_GOOGLE_SUPERVISORS` / `BINSIGHT_GOOGLE_CREW`.
- **Shared passwords**, one per role: `BINSIGHT_DASHBOARD_SECRET`
  (supervisor) and `BINSIGHT_CREW_SECRET` (crew).

Signing in sets an httpOnly, `SameSite=Strict` session cookie
(`server/session.js`), Secure over HTTPS, that's required by every bin route
and by the WebSocket, and retires any session the same browser had before.
Sessions last 12 hours (`BINSIGHT_SESSION_TTL_MS` to change), end immediately
on Log out, and don't survive a server restart (the signing key is generated
fresh each boot, on purpose — see the comment at the top of
`server/session.js`), so everyone signs in again after a deploy. Every
response also carries a Content-Security-Policy and refuses to be framed.

With Google sign-in, the server log names each person (`[auth] … signed in`,
`[action] bin-3 marked emptied by "sam@city.ca"`). The shared passwords can't:
they stop a stranger on the internet from reading live bin data or issuing
commands and keep crew phones from doing supervisor things, but don't say
*which* person did something. So a pilot that promises named users, with a
record of who did what, needs Google sign-in; the shared passwords alone
don't provide that.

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
checks and connection limits, rate limits, security headers, SQL-injection
and script payloads typed into fields, oversized and non-JSON bodies, and a
404 (not the app's page) for a file that isn't there.
`test/google.test.js` runs whole Google sign-ins against a stand-in for
Google (`test/mock-google.mjs`): who gets which role, and every refusal —
unlisted accounts, look-alike domains, unverified emails, a mismatched state,
forged, edited, expired or misdirected ID tokens, and open-redirect attempts.

`npm run test:e2e` builds the app and walks through it in your installed Edge
or Chrome (headless), as a supervisor on a desktop and a crew member on a
phone: login (password and Google), every page's address, Back and reload,
counts, undo, the map, a bin's page, the register-a-bin form's checks,
keyboard use, removing a bin, roles, logout, a network that blocks the live
connection, and what the crew sees when the server drops. It prints where it
saved screenshots. Set `BINSIGHT_E2E_BROWSER` to a browser's path to use a
different one.

`npm run test:site` builds the website into a temporary folder with test
settings and checks it in the same browser, at desktop and phone sizes:
- the build refuses missing settings;
- tags, robots.txt and sitemap carry the domain;
- the demo loads only when it's scrolled near, and a tap on the phone reaches
  the dashboard;
- the full-screen demo: its pages' addresses, the map, a bin's page (also
  after a reload), Reset (also with a bin open), and a map that fails to
  download showing a message instead of a blank page;
- the price calculator, the pilot form and the email it writes;
- the 404 page;
- nothing scrolls sideways or stays hidden, including with reduced motion or
  JavaScript off;
- no console errors.

These use throwaway secrets and databases, never your `.env` or data.

GitHub Actions (`.github/workflows/ci.yml`) runs `npm test`, both builds and
`npm audit` on every push to `main` and every pull request, and Dependabot
(`.github/dependabot.yml`) proposes dependency updates weekly. How to report a
security problem: [SECURITY.md](SECURITY.md).

## Stack

- React 18 + Vite 7 (frontend), with a small router of its own
  (`src/router.jsx`): real addresses, real links, no extra package
- Express + `ws` (backend: REST, WebSocket push)
- `cors` + `express-rate-limit` (origin allowlist, per-route rate limits)
- Google sign-in: OpenID Connect with PKCE, checked with Node's own `crypto`
  (`server/google.js`)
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

Browsers: current Chrome, Edge, Firefox and Safari, on desktop and phone
(roughly 2022 versions on). Older ones get a message instead of a blank page,
as does a browser with JavaScript off; a browser that blocks cookies is told
so at sign-in; and on networks that block WebSockets (some company proxies
and guest WiFi) the app checks the server every 15 seconds instead of going
"disconnected".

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

- **Named accounts need Google.** With Google sign-in each person is named
  and can be removed from the list; with the shared passwords there's no
  per-user identity, and revoking one person means changing that role's
  password. Either way, who-did-what is in the server log, not in the
  database or on a page in the app, and changing the Google lists takes a
  restart.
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
- **Sensor payloads are decoded upstream.** Binlet reads
  `fillPercentage`/`batteryPercentage`, not raw radio bytes. With TTN that's a
  payload formatter (see Connecting The Things Network), written once per
  sensor model from its datasheet. ChirpStack's webhook format isn't
  translated yet; it can post Binlet's own format through a codec, or get an
  adapter like `server/ttn.js`.

## License

No license is granted. The source is public so it can be reviewed and the
work can be checked, but it isn't open source: all rights reserved.
