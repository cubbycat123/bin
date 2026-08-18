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

## Task 3 — Marketing site, `ad-website/` (done)

Fully independent project: its own `package.json` ("binsense-site"), its own
`vite.config.js`, its own `node_modules`/`dist` (already covered by the root
`.gitignore`'s unanchored `node_modules`/`dist` patterns — verified nothing
from either got staged). Vanilla HTML/CSS/JS + GSAP, not React — a single
static page doesn't need a component framework, and this keeps "fully
independent" true trivially rather than by convention.

**Content — every claim traced to a source fact in the brief**, nothing
invented: the problem/solution framing, the $100 + $10/mo pricing, the
Bigbelly/Sensoneo/Enevo positioning, and the stage section (two Grade 11
co-founders, Mississauga, real working prototype, no paid customers yet,
free 30-day pilots for Canadian universities/malls/venues/hospitals) are all
lifted directly from the brief's source-facts list, not embellished. No
Schiphol reference anywhere. No fake testimonials, customer counts, or
"X sensors deployed" — the one data-shaped visual (the hero fill gauge) has
an explicit on-page caption stating it's illustrative, not live data.

**Design**, following the `frontend-design` skill's brainstorm-then-critique
process (both skills loaded and read before writing any code, per the
brief): rejected the three generic AI-default looks (warm-cream+serif,
dark+neon, broadsheet-newspaper) in favor of a "technical datasheet"
identity grounded in what this company actually has to sell — precise
numbers, not vibes, since it can't show traction yet. Space Grotesk
(headlines) + Inter (body) + JetBrains Mono (pricing figures, spec labels,
eyebrows) — three roles doing three different jobs, not decoration. Palette:
ink #17181C / paper #F6F5F1 / a burnt-orange signal color / steel gray —
see the accessibility fix below for why the exact hex values changed from
the first pass. Signature element: an abstracted fill-gauge in the hero that
animates from empty to past-threshold, illustrating the actual sensing
mechanism (a reading rising, a threshold that would trigger a pickup) —
deliberately not a literal bin illustration (no real product photography
exists to reference) and deliberately not a fake live counter.

**Motion**, per `animation-reference/gsap-motion-reference.md` (read before
writing any animation code, as instructed) and the `emil-design-eng` skill:
GSAP + ScrollTrigger, `gsap.matchMedia()` gating everything behind
`prefers-reduced-motion` (animations are never created for a reduced-motion
visitor, not created-then-skipped). Two signature moments, not motion
everywhere: (1) hero entrance — staggered fade/rise (~90ms stagger,
power3.out) plus the fill-gauge sequence (rises to a neutral-colored 65%,
then crosses into signal-orange at the threshold, ending settled at 78% —
one clear "this just became actionable" moment); (2) scroll-triggered
section reveals, once each, `power`-family easing, ~500ms, staggered ~70ms
within grouped cards. Buttons get `scale(0.97)` on `:active`. Reduced-motion
visitors get the real settled end-state instantly, not a frozen starting
frame — content is never hidden waiting on motion that won't run.

**Two real bugs found and fixed via actual browser testing** (Playwright +
Chromium, driving the real `npm run build` output, not just eyeballing the
source):
1. A temporal-dead-zone `ReferenceError` in the minified production build —
   `THRESHOLD_PCT`/`END_PCT`/`START_PCT` were `const`-declared *after* the
   `gsap.matchMedia()` calls that reference them, but those calls run their
   callback synchronously for an already-matching media query, before the
   later `const` line had executed. Invisible in dev (Vite's unminified
   dev-server ordering happened to mask it), broke immediately in the actual
   production build. Moved the constants above the matchMedia calls.
2. A GSAP timeline sequencing bug — used `'<'`/`'<0.1'` position parameters
   intending "right after the previous tween ends," but `'<'` actually means
   "at the same start time as the previous tween." Two tweens ended up
   fighting over the same property (`proxy.pct`) simultaneously, and the
   gauge settled at the threshold value (65%) instead of the intended
   endpoint (78%). Fixed with an explicit `addLabel('threshold')` instead of
   relative offsets — found by literally reading the gauge's resting value
   after the animation settled, not by inspecting the code a second time.

**Accessibility issue found and fixed, not just assumed correct**: computed
real WCAG contrast ratios for every text/background color pair before
calling the palette final (`rams` is explicitly named in the brief for this
task, but its actual job — reviewing what's already built — fit better as a
post-build check than a pre-build one, so I ran the check directly rather
than invoking it as a planning step). Two of the four palette colors failed
outright: the signal-orange at `#FF6B35` was 2.60:1 on the paper background
(needs 4.5:1 for text, 3:1 even for non-text UI elements) — used for every
eyebrow label, the step numbers, and the button's hover-state text. Steel
gray `#767B87` was 3.89:1 (needs 4.5:1) — used for captions, prices, nav
links. Fixed by keeping the vibrant `--signal` (#FF6B35) for large fills/
backgrounds only (the gauge fill, the button's hover background, a
decorative dot) and adding a darkened `--signal-text` (#C44016, 4.7:1 on
paper) for every actual text/outline/focus-ring use; darkened `--steel`
itself to `#5F6472` (5.4:1) since every one of its uses was text. Also
fixed the button hover state's text color (was staying paper-on-white at
2.6:1 against the new orange background; switched to ink-on-orange at
6.3:1). Rebuilt and re-verified all four fixes visually and by re-computing
every ratio — nothing shipped on "looks fine."

**Verified beyond a visual check**: production build succeeds cleanly: no
console errors, no page errors (confirmed with error listeners attached
*before* navigation, not after — an earlier pass of this same check missed
the TDZ bug above because the listener was attached too late). Simulated a
real incremental scroll (not just a `fullPage` screenshot, which resizes
the viewport in one shot and never fires the scroll events `ScrollTrigger`
needs — confirmed this by checking the DOM directly: 0 elements still
carrying the hidden class after a real scroll-through, all sections with
correct non-zero heights and `opacity: 1`) to confirm every section
actually reveals for a real visitor. Checked reduced-motion behavior
separately (content visible immediately, gauge shows its settled end state,
no animation runs). Checked mobile viewport (390px) — layout stacks
correctly, nav collapses to logo + CTA only (no hamburger menu built; the
whole page is one scroll, nothing is unreachable, judged not worth the
added scope tonight). Verified the pilot form's `mailto:` construction
directly — correct recipient, subject, and body with real field values,
properly URL-encoded.

**Flagged, not guessed**: the pilot form needs a real inbox before this
site goes anywhere near production. There's no company contact email
anywhere in this repo (checked README, `.gitignore`, `.env.example`,
`package.json`, git log) — the only email on file is the repo owner's
personal Gmail from their git commit author field, which isn't something
I'll publish on a public page without being asked to. Using it, or
inventing a plausible-looking company address, would both be a form of
fabrication the brief explicitly rules out. The form currently points at
`pilot@binsense.example` — the `.example` TLD is reserved by RFC 2606 and
guaranteed to never resolve, so this is unambiguously a placeholder, not a
real-looking fake. It's marked with an HTML comment directly above the form
in `ad-website/index.html` and in a comment in `main.js`. **Founder: swap
`PILOT_INBOX` in `ad-website/src/main.js` for a real address before this
site is shown to anyone outside this repo.**

**Pre-existing, unrelated, left alone**: same class of issue as Task 1 —
`npm install` in `ad-website/` reports 2 vulnerabilities, both in the same
Vite/esbuild dev-tooling chain as the root project, not introduced tonight.

### Task 3 addendum — design/animation rework after direct review

The founder looked at the built site directly (not just this file) and
called out real problems: the hero read as the single most generic
AI-generated SaaS layout (logo-left/nav-center/CTA-right, text-left/card-
right split), the fill-gauge was a plain progress bar rather than something
that looked like an instrument, scroll animation wasn't visibly registering,
the page felt sparse with no texture/depth, and the animation budget was too
conservative given the brief's own instruction to use GSAP's full toolkit
(ScrollTrigger, SplitText, Flip) rather than two minimal moments. All fair —
recorded here rather than quietly rewritten over, since the first pass was
committed and described as done.

**What was actually wrong, found by testing rather than assuming:**
- The reduced-motion question was checked directly rather than guessed at:
  Playwright's default (non-reduced-motion) context fires ScrollTrigger
  correctly with zero errors, so the code path itself was sound. The most
  likely explanation for what was seen is a reduced-motion OS/browser
  setting — the site's scroll-reveal system correctly (per WCAG) skips
  animation for that preference and just shows content, which looks
  identical to "no scroll animation happening." Hardened regardless: all
  initialization now waits on `document.fonts.ready`, which also fixes a
  real gap — ScrollTrigger caches trigger positions at creation time, and
  async web-font loading shifts every heading's height afterward, which
  shifts every section below it.
- A genuine bug, found by inspecting actual computed positions rather than
  eyeballing a screenshot: the sonar-ping rings (meant to pulse from the
  sensor icon) were rendering at wildly wrong coordinates, sometimes
  entirely off-screen — GSAP's default SVG transform-origin handling
  doesn't resolve a CSS `transform-origin: center` correctly for an SVG
  shape with no explicit `cx`/`cy` inside a group using an SVG `transform`
  attribute. Fixed with GSAP's `svgOrigin` (built for exactly this) and
  explicit `cx`/`cy` on each ring. This was very likely also the "stray
  orange dot" visible floating in an unrelated part of the page in the
  first build.

**What was rebuilt, not just decorated:**
- The hero's two-column grid (the actual thing making it read as templated)
  is gone. The instrument now bleeds past the text column toward the
  viewport edge as a large asymmetric background presence instead of
  sitting in a boxed card matched to the text column's height.
- The instrument itself changed shape, not just detail level: the original
  wide/short trapezoid read as a drinking cup. Narrower and taller (closer
  to a graduated cylinder) reads as a measuring instrument instead — closer
  to what it's actually supposed to depict. Tick marks moved to one
  consistent column instead of following the taper, sharp corners instead
  of rounded, a real digital-readout-style panel overlapping the vessel
  instead of stacked neatly beneath it.
- A visible background texture (blueprint-style grid, parallax-scrolled)
  replaced the first pass's texture, which technically existed but was
  effectively invisible at 5% opacity.
- Dead space in the hero was filled with something useful, not padding: a
  compact spec row restating facts already established elsewhere on the
  page (report interval, radio type, install method) in the datasheet
  visual language already established — no new claims, just denser
  presentation of existing ones.
- Motion, substantially expanded: `SplitText` line-masked reveals on every
  headline (hero and per-section, layered on top of the simpler body-copy
  fade so headlines read as more considered than surrounding text); a real
  `Flip`-animated interaction on the competitor comparison cards (clicking
  one expands it via an actual grid reflow, not a decorative toggle);
  Motion-driven spring physics on buttons and a mouse-tracking tilt on
  cards (real interruptible spring interpolation, not CSS transitions);
  scroll-scrubbed connecting-line fill through the "how it works" steps;
  count-up animations on every dollar figure and the Bigbelly comparison
  stat; continuous (not one-shot) sonar-ping animation on the sensor icon,
  paused off-screen as a cheap performance measure.
- The pilot form — functionally unchanged, still a real `mailto:` handoff,
  no backend — got the same technical-panel treatment (corner brackets,
  border, elevation) as the rest of the system; it was the plainest section
  on the page despite being the actual conversion point.

**Verified by actually looking, not just checking for exceptions**: every
change in this pass was screenshotted with Playwright and reviewed as
images — hero, each section, the Flip interaction after clicking, button
hover state, card tilt, a 390px mobile viewport, and the reduced-motion
path — across three build-screenshot-look-critique-fix cycles on the hero
specifically (the sonar bug, then the cup-shaped vessel, then the dead-space
fill), plus one broader pass across every other section. Console/page-error
listeners were attached *before* navigation each time — a mistake in an
earlier verification pass (attaching them after) is exactly how the sonar
bug's symptom went unnoticed initially.

---

## Task 4 — Research (done, including the "if time remains" item)

TTN v3 webhook schema research is covered under Task 2 above, not repeated
here — that's where it's actually used.

**`Financials/unit-economics.md`** (new file — none existed to edit
placeholders in, same situation as the Competitors file below): sourced one
real, currently-listed part per BOM category the brief asked for, each with
a link and today's date, pulled from live DigiKey pages:

- Ultrasonic sensor — DFRobot A02YYUW, $17.88
- LoRa/MCU module — RAK3172-8-SM-NI (STM32WLE5 SiP), $10.27 down to $6.92
  at 900 units
- Battery — two real Li-SOCl₂ options at different capacity/cost points
  (Tadiran TL-5903 AA $9.30, or TL-5930 D-cell $25.11), flagged that
  choosing between them needs an actual measured power budget from a
  prototype, not a guess
- Enclosure — Hammond 1591XXCSFLBK, $7.32 — and caught a wrong IP rating
  along the way: a first-pass search summary called it IP65, the actual
  DigiKey listing says IP54. Went with the verified number, noted the
  correction in the file so it's not silently wrong.

Computed a rough parts-only total (~$45–61/unit depending on battery
choice) against the $100/sensor price point — real math from the sourced
numbers, not a fabricated margin figure — with an explicit caveat that this
excludes PCB, assembly, antenna, and labor, none of which were priced
tonight because there's no schematic yet to price them against.

**`Competitors/competitor-analysis.md`** (also a new file): Bigbelly
(~$4,000/unit purchase or ~$4,560/unit on a 5-year lease, third-party
source, no official Bigbelly pricing exists publicly), Sensoneo (found two
conflicting numbers for the same product — €208.90 read directly off the
live page vs. €329.90 from an AI search summary citing what looked like the
same source — flagged as unresolved rather than picking one silently), and
Enevo (no public per-unit price exists anywhere; confirmed quote-only,
which if anything reinforces the pitch's existing claim about their sales
model rather than requiring a pricing update). None of the three publish
official pricing — noted plainly rather than presenting reseller/estimate
figures as confirmed quotes.

Both files are genuinely new — flagging again here (having already said so
at the top of each file) because the brief's phrasing ("replace the current
`$[ ]` placeholders," "verify the pricing already cited") assumes both
files existed with prior content. Neither did anywhere in this repo, on
this branch or `main`. Wrote them fresh to the same standard the brief
asked for — sourced, dated, honest about what's estimate vs. confirmed —
rather than treating the missing files as a blocker.

---

## Where the night landed

All four tasks done, in priority order, nothing left half-finished.
Everything is committed incrementally on `overnight/security-and-site`
(commit-per-logical-piece, see `git log` on this branch) — nothing is
sitting uncommitted. Ready for the founder to review and merge by hand;
nothing was pushed, deployed, or merged to `main`.

**Read this before anything else customer-facing happens:**
1. `ad-website/src/main.js` — `PILOT_INBOX` is a placeholder
   (`pilot@binsense.example`, an RFC 2606 address that will never resolve).
   Swap it for a real inbox before the site is shown to anyone outside this
   repo.
2. The dashboard's session auth is one shared team password, not per-user
   named accounts — see Task 1's "real limitations" section above before
   telling a pilot customer how dashboard access works.
3. `Financials/unit-economics.md` and `Competitors/competitor-analysis.md`
   are both brand-new files with real, dated, sourced numbers — but several
   entries are explicitly flagged as needing a second look (the
   AA-vs-D-cell battery power budget, the Sensoneo price discrepancy).
   They're a solid starting point, not a final answer.
4. `server/ingest.js` documents exactly what a real TTN/ChirpStack
   integration needs (a payload formatter written against the real
   sensor's byte format) — nothing there is wired into a live route, by
   design, because that byte format doesn't exist yet to build against
   honestly.
