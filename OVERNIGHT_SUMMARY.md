# Overnight summary — 2026-08-18

Branch: `overnight/security-and-site`, off `main` at `b40989a`. Written as the
work happened, task by task, in priority order (1 → 2 → 3 → 4 per the brief).
Each numbered change below corresponds to its own commit — see `git log` on
this branch for the full diffs and reasoning; this file is the narrative, not
a duplicate of the commit messages.

---

## Task 1 — Backend security fixes (done)

Starting state, confirmed by reading `server/index.js` on `main` before
touching anything: item 1 (uplink shared-secret auth) was **already done** —
it landed in the `cleaner-ui` merge before tonight and was verified working,
not rebuilt. Items 2–6 were genuinely open.

1. **Input validation on uplink payloads.** Already mostly solid —
   `fillPercentage`/`batteryPercentage`/`lat`/`lng`/`fCnt` were all validated
   with a 400 on malformed input. The one gap: `deviceId` accepted any
   non-empty string with no upper bound. Added a 128-character cap. Also
   added `PRAGMA busy_timeout=5000` (sqlite-expert guidance) since uplinks,
   dashboard writes, and the offline sweep now all hit the same SQLite file
   more often than before.
2. **Authorization on bin CRUD + dashboard reads.** New `server/session.js`:
   a shared operator password (`BINSIGHT_DASHBOARD_SECRET`) exchanged for a
   signed, expiring session cookie. `requireDashboardAuth` now guards
   `GET/POST/DELETE /api/bins*` — **including the GETs**, not just the
   writes the brief listed. Reasoning: leaving reads open would make the
   WebSocket auth (item 6) pointless, since anyone blocked from `/ws` could
   just poll `GET /api/bins` instead and get the same live data.
3. **CORS.** Locked to an explicit allowlist (`BINSIGHT_ALLOWED_ORIGINS`,
   defaults cover `npm run dev` and `npm run server` unmodified) instead of
   no policy at all.
4. **Rate limiting.** `express-rate-limit`: 120/min/IP general, 30/min/IP on
   `/api/uplink` specifically (sensors report every 30 min per the pitch
   materials, so this is generous headroom), 10/15min/IP on `/api/login`
   (brute-force guard on the one new password-guessing surface this adds).
5. **WebSocket auth.** `verifyClient` on the `WebSocketServer` rejects at
   the HTTP-upgrade layer — before a socket is ever handed out — using the
   same session cookie as the REST routes.
6. **Frontend login gate.** Not explicitly asked for in Task 1's wording,
   but a direct, unavoidable consequence of #2/#5: once bin routes and the
   WebSocket require a session, the existing dashboard SPA had no way to
   ever produce one, and would just look permanently broken. Added
   `src/components/Login.jsx` + wiring in `src/main.jsx`/`sensorApi.js`, and
   a "Log out" action in the sidebar (there was previously no way to end a
   session from the UI at all). Flagging this because it's `src/` work under
   a task titled "backend security fixes" — it's a required consequence of
   doing #2/#5 correctly, not scope creep, but worth being upfront that it
   happened.

**Auth mechanism, precisely** (for explaining this to Micha at Schiphol or
any pilot customer who asks): two independent shared secrets, not per-user
accounts.
- `/api/uplink` — a static bearer token (`X-Uplink-Secret` header, or
  `Authorization: Bearer`) compared with a constant-time hash comparison.
  This is what LoRaWAN network servers (TTN, ChirpStack) actually support
  configuring on an outbound webhook — a fixed header value, not a
  per-request signature.
- Dashboard (`/`, `/worklist`, all bin routes, the WebSocket) — one shared
  password for the whole team, exchanged via `POST /api/login` for a signed,
  httpOnly, `SameSite=Strict` session cookie. The signing key is generated
  fresh at process start and never persisted, so a server restart
  invalidates every session (everyone re-logs-in after a deploy) — a
  deliberate simplicity trade to avoid a second secret to configure and a
  key-rotation story.

**Real limitations of that choice, stated plainly rather than glossed over:**
- **Not per-user.** One password behind which any number of people can sit.
  No audit trail of *which* team member did something, no way to revoke one
  person's access without changing the password for everyone. The pilot
  agreement template's "dashboard access for up to 5 named users" language
  (as described in the brief — the actual template file isn't in this repo;
  see the note at the bottom of this file) is **not literally satisfied** by
  this. It satisfies the underlying security need (a stranger on the
  internet can't read live bin data or issue commands) but not the
  named-user/audit-trail part. If a customer asks specifically about
  per-user access or revocation, that's honestly still a gap — the answer
  should be "one shared team password today, real accounts are the next
  step," not something implying named logins already exist.
- **Logout doesn't revoke early.** The token is stateless (self-verifying,
  no server-side session table), so a copied cookie stays valid until its
  12h expiry even after the browser that issued it logs out.
- **No `trust proxy` configuration.** Fine for the current single-process
  deployment (`npm run server`); if this ever sits behind a reverse proxy or
  load balancer terminating TLS, `app.set('trust proxy', ...)` needs a
  specific hop count (not `true` — that opens a rate-limit-bypass via a
  spoofed `X-Forwarded-For`) before rate limiting and the cookie's `Secure`
  flag see the real client. Not configured because no such deployment
  exists yet — deliberately not guessing at a topology that isn't real.

**Verified, not just written:** a Node script drove the real server through
unauthenticated-401, wrong-password-401, WS-rejected-at-handshake,
correct-login-sets-cookie, cookie-unlocks-REST-and-WS, uplink-auth-unaffected,
and logout-clears-cookie. A scripted Playwright run then drove the actual
`npm run dev` dev server end-to-end in a real (headless) browser: login
screen shown pre-auth, dashboard hidden, wrong password shows an error,
correct password reveals a working dashboard with a live WebSocket feed, log
out returns to the gate. Screenshots were reviewed during the session, not
kept in the repo.

README updated: setup steps, API table, a new "Dashboard access" section
explaining the model above, and the `curl` device-registration example
rewritten to actually work against the now-authenticated endpoint (login
first, reuse the cookie) — re-verified against a running server after
editing, not just written by hand.

**Pre-existing, unrelated, left alone:** `npm install` reports 4
vulnerabilities (esbuild/postcss/nanoid/vite) — all in dev-tooling
(`vite`'s dependency chain), predate tonight's changes, unrelated to
anything touched here, and fixing them risks a Vite major-version bump.
Also noticed `npm run dev` logs a Vite dependency-resolution error for
`public/sensor-mount.html` (imports `three`, which isn't installed) — this
is a separate, unrelated in-progress feature (there's a `3d-model` branch on
the remote), doesn't affect the main dashboard at `/`, and wasn't touched.

---

## Task 2 — LoRaWAN pipeline audit (done — audit only, no hardware-facing code shipped)

**Payload shape: confirmed real mismatch.** Looked up The Things Stack v3's
actual webhook schema (thethingsindustries.com/docs, cross-checked two pages
— see sources below). A real TTN v3 uplink webhook is a deeply nested
envelope:

```json
{
  "end_device_ids": { "device_id": "...", "dev_eui": "...", "dev_addr": "..." },
  "received_at": "2026-...Z",
  "uplink_message": {
    "f_cnt": 41,
    "f_port": 1,
    "frm_payload": "gkHe",
    "decoded_payload": { "...": "whatever the payload formatter emits" },
    "rx_metadata": [ { "gateway_ids": {...}, "time": "...", "rssi": -35, "snr": 5 } ],
    "settings": { "data_rate": {...}, "coding_rate": "4/6", "frequency": "868300000" }
  }
}
```

`POST /api/uplink` today expects a flat body —
`{deviceId, fillPercentage, batteryPercentage, lat, lng, fCnt, deviceTime}` —
which is the simulator's shape, not a real network server's. Posted as-is
against a real TTN webhook, `payload.deviceId` would be `undefined` (the
real field is nested at `end_device_ids.device_id`) and every real uplink
would be rejected as invalid. This confirms the concern in the brief exactly
— **not fixed tonight**, see below for why, but now precisely documented
with a corrected translation sketch in `server/ingest.js` (the file already
had a comment sketching a future adapter; it had a real inaccuracy —
`msg.uplink_message.settings.time`, which doesn't exist in the real schema —
now corrected, and expanded with the actual verified TTN envelope).

**Raw-byte decode step: confirmed genuinely missing, exactly as suspected.**
`frm_payload` is the actual raw bytes off the radio, base64-encoded.
`decoded_payload` — the field the current design would need to read
`fillPercentage`/`batteryPercentage` from — **only exists if a payload
formatter is configured on the network server** (a JS `decodeUplink()`
function, written against this specific sensor's byte layout, that a human
has to author once the real hardware's format is known). Nothing in this
codebase decodes raw LoRaWAN bytes anywhere, and nothing here assumed
otherwise incorrectly — the README's existing "Known gaps" section already
said this honestly ("Sensor payloads are pre-decoded"). Confirming it against
the real schema doesn't change the conclusion, it just makes the exact shape
of the missing piece precise: **someone needs to write a TTN payload
formatter against the real sensor's byte format before any real uplink can
be ingested**, and the formatter needs to emit fields literally named
`fillPercentage`/`batteryPercentage` (or an adapter needs to rename them) to
match what `receiveUplink()` already validates.

**Device-clock timestamp: no such field exists at the envelope level.**
`server/ingest.js`'s existing `deviceTime` handling assumes a device-side
timestamp might arrive; TTN's envelope has no device-RTC field, only
`received_at` (network-server receipt) and `rx_metadata[].time` (gateway
receipt) — both receipt-side, not the device's own clock. If device-side
timing ever matters, the sensor firmware has to embed its own timestamp in
its payload bytes for the (not-yet-written) payload formatter to decode.
Not a bug to fix — `receiveUplink()` already falls back to receipt time
gracefully when `deviceTime` is absent — just worth knowing going in.

**Why no adapter was wired in tonight:** building the translation *shape* is
safe (verified against real, documented TTN schema — now in the corrected
`server/ingest.js` comment). Actually wiring a byte-decode step into a live
route would mean inventing a byte layout with no factual basis — there's no
confirmed sensor model/firmware in this repo to decode against, and Task 4's
BOM research (below) shows the hardware choice itself isn't finalized. That
would be fabricating a decoder, not fixing one. This matches the brief's own
scope line: "don't build a full production LoRaWAN integration tonight."

**Offline-sweep timing: audited, no bug found.** `OFFLINE_AFTER_MS` in
`src/config.js` is 6 hours; the sweep interval (`OFFLINE_SWEEP_MS` in
`server/index.js`) is 60 seconds — but the 60s number is just how often the
check runs, not the threshold itself. Against a 30-minute expected report
interval, 6 hours is **12 missed cycles** before a bin flips to offline —
there's no risk of the "flagged offline after one missed cycle" scenario the
brief worried about. If anything this is on the conservative/slow side for
*useful* fault detection (a genuinely dead sensor takes up to 6 hours to
show as offline on the dashboard) — flagging as a tuning opportunity, not a
bug: a common IoT convention is ~2.5–3× the expected interval (so roughly
75–90 minutes here), which would still absorb 2 missed cycles of jitter
without a false positive while surfacing a real fault ~4x faster than today.
**Not changed tonight** — this is a customer-visible product/UX call
(how quickly "offline" appears on the dashboard), not a clear bug, so it's
the founder's call to make, not mine to guess at.

Sources: [The Things Stack webhooks](https://www.thethingsindustries.com/docs/integrations/webhooks/), [The Things Stack data formats](https://www.thethingsindustries.com/docs/integrations/data-formats/)

---
