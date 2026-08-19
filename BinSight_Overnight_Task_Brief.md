# BinSight Overnight Task Brief

You're running unattended overnight on a real repo (github.com/cubbycat123/bin) that's heading toward real pilot conversations with real organizations. Work carefully, don't guess on anything destructive, and leave a clear summary for the morning.

## Repo layout — read first

The repo root (`bin/`) already contains the existing dashboard app at its top level (`server/`, `src/`, `public/`, etc.) — do not move or restructure this, it's already correctly organized.

An empty folder already exists at `ad-website/` (inside the repo root, sibling to `server/`/`src/`/`public/`) — this is where Task 3 (the marketing site) goes. Build it there as a fully independent project — its own `package.json`, its own build setup, its own everything. Do not mix its files into `src/`, `server/`, or `public/`, and do not let it share the dashboard's build config. It should be committed as part of the same repo/branch, just structurally isolated.

A reference file may exist at `animation-reference/gsap-motion-reference.md` at the repo root — read it before writing any animation code for Task 3 (see that task for details). If it isn't there, fetch current docs from gsap.com and motion.dev directly instead of relying on memory, since both libraries' APIs and licensing have changed in the last couple of years.

## Skills installed in this environment

This machine has 25 skills installed globally, vetted individually (source reputation checked, install scripts read for malicious content). Use them where relevant, and note the one deliberate exclusion below:

- **`vercel-react-best-practices`** (Vercel Labs) — apply this to any dashboard component work, especially anything touching how the UI re-renders on incoming WebSocket uplinks. This is the biggest engineering gap in the repo (rendering perf / component architecture), so lean on it whenever Task 1 or Task 2 work touches `src/`.
- **`sqlite-expert`** — apply this to any SQLite work in Task 1 (e.g. session/token storage for the new auth) and Task 2. Specifically: WAL mode + `busy_timeout` instead of raw `SQLITE_BUSY` handling, `PRAGMA user_version` for schema migrations, `EXPLAIN QUERY PLAN` before assuming a query is fine. This matches the actual driver in `server/db.js` (`node:sqlite` / `better-sqlite3` fallback).
- **`leaflet`** — only relevant if any task requires touching `src/components/MapView.jsx`. Not currently in scope for Tasks 1–4, but available if something there needs fixing along the way.
- **`playwright-cli`** (Microsoft, official) and **`playwright-best-practices`** — available if you add any verification tests for the auth/WebSocket changes in Task 1. Not required, but if you want to sanity-check the new WebSocket auth handshake actually rejects unauthenticated connections, this is the right tool rather than a manual curl check alone.
- **`vite`** and **`vitest`** (Anthony Fu, Vite core team) — use for the `ad-website/` build setup in Task 3, and for any unit tests you add around the new auth/validation logic in Task 1.
- Design/animation skills (`web-design-engineer`, `frontend-design`, `improve-ui`, `rams`, `shadcn`, `ui-skills-root`, and the Emil Kowalski animation set) — see Task 3's "Design & animation standard" section below.
- **`preview-leaflet`** — a standalone bash tool that generates an HTML map preview in a browser tab. Not a Leaflet coding reference; skip it unless you specifically need a throwaway map preview.

**Do not use `nodejs-express-server`.** It was installed but flagged as mismatched to this codebase: it defaults to CommonJS `require()` while this project is `"type": "module"`, its database reference is PostgreSQL+Sequelize while this project uses `node:sqlite`/`better-sqlite3`, and its auth reference is JWT-boilerplate that doesn't match the lightweight session/token auth Task 1 asks for. If it auto-loads for anything touching `server/index.js`, disregard its suggestions and follow the patterns already established in this codebase instead.

## Guardrails

- Work on a new branch (e.g. `overnight/security-and-site`), never commit directly to `main`. Leave it ready for the founder to review and merge by hand.
- Never invent or commit real secrets. If a fix needs an API key or token, add it as an environment variable with a placeholder in `.env.example`, not a real value. (Note: `.env` is already correctly gitignored in this repo — keep it that way.)
- Don't deploy anything live. No pushing to production, no calling any real customer-facing service.
- Don't fabricate content anywhere — not in code comments, not on the webpage, not in commit messages. Every number, quote, or claim on the marketing page must come from the source facts listed in Task 3 below, nothing invented.
- If a task is ambiguous or a fix is destructive/uncertain, stop and leave a clearly flagged note in the summary instead of guessing.
- At the end, write `OVERNIGHT_SUMMARY.md` at the repo root: what changed, what you decided and why, what you're unsure about, and a short list of things the founder should review first thing.

## Task 1 — Backend security fixes (highest priority, do this first)

The following was confirmed by direct code review of `server/index.js` on the `main` branch. Fix all of it:

1. `POST /api/uplink` has no authentication. Anyone who knows/guesses a device ID can post fake sensor data. Add a shared-secret check (e.g. a bearer token or header value compared against an environment variable) before accepting any uplink payload. Real LoRaWAN network servers (The Things Network, ChirpStack) support configuring a static header/token on their outbound webhook — document how to set that in the README.
2. No input validation on uplink payloads. Validate `deviceId`, fill percentage, battery percentage, and any lat/lng fields before storing or broadcasting — reject malformed payloads with a 400 instead of passing `req.body` straight through.
3. `POST /api/bins`, `DELETE /api/bins/:id`, and `POST /api/bins/:id/collect` have no authorization. Any client can create, delete, or falsify collection status. Add authentication (session or token-based — pick the simplest thing that actually works, this doesn't need to be enterprise-grade) so only the dashboard's logged-in user can call these.
4. No CORS restriction. Lock CORS down to the actual frontend origin(s) instead of the open default.
5. No rate limiting anywhere. Add basic rate limiting (e.g. `express-rate-limit`) on all API routes, tighter on `/api/uplink`.
6. WebSocket has no auth. Anyone can connect and read live bin data. This directly contradicts the pilot agreement template, which promises "dashboard access for up to 5 named users on your team" — right now nothing enforces that. Add a lightweight auth handshake on WebSocket connection (token in the connection query string or first message is fine at this stage).

When done, update the README's architecture section to note these are now in place, and note in `OVERNIGHT_SUMMARY.md` exactly what auth mechanism you chose (so it can be explained accurately if a customer or Micha at Schiphol — who specifically asked about security in a real email — asks how it works).

## Task 2 — LoRaWAN data pipeline audit

The current `/api/uplink` handler was built against a simplified/simulated payload shape. Before this touches a real gateway:

- Compare the current expected uplink payload shape against a real LoRaWAN network server webhook format — The Things Network v3's uplink webhook JSON is the standard reference (look up its actual schema: `end_device_ids`, `uplink_message.decoded_payload`, `rx_metadata`, etc.) — and confirm the handler can actually parse a realistic payload, not just the simulator's shape.
- Confirm there's a real decode step for raw sensor bytes (most LoRaWAN devices send raw bytes that need a payload decoder/codec, either on the network server side or here) — if this is currently assuming pre-decoded JSON, flag that clearly as a gap in the summary, since it means real hardware integration needs a codec written that doesn't exist yet.
- Check the offline-detection sweep (currently every 60s) against realistic uplink intervals — the pitch materials say sensors report every 30 minutes, so confirm the offline threshold makes sense relative to that (a 60-second sweep checking against a 30-minute expected interval — get the timeout logic right, don't mark a bin offline after one missed 30-min cycle if that's actually normal jitter).
- Don't build a full production LoRaWAN integration tonight — the goal is auditing and fixing clear bugs/mismatches, not shipping a finished hardware integration.

## Task 3 — Marketing/advertising webpage (`ad-website/`)

Build a single, polished landing page (or small site) for BinSense, as its own fully independent project inside `ad-website/` (see "Repo layout" above). Use only these source facts — do not invent testimonials, user counts, customer names, or results that don't exist yet:

- Problem: Cleaning crews at malls, universities, and venues empty trash cans on fixed schedules regardless of actual fill level — wasted labor on empty bins, overflow on others.
- Solution: A battery-powered ultrasonic sensor that mounts inside any existing bin, reports fill level over LoRaWAN every 30 minutes, feeds a dashboard that ranks bins by urgency.
- Pricing: ~$100/sensor one-time, $10/sensor/month subscription.
- Stage — be accurate about this: a real, working (if early/rough) hardware prototype exists. No paid customers or completed pilots yet. Two Grade 11 co-founders, Mississauga, Ontario. Currently offering free 30-day pilots to Canadian universities, malls, venues, and hospitals.
- Differentiation vs. competitors: cheaper and faster to deploy than Bigbelly (which replaces the whole bin), lighter-weight sales process than Sensoneo/Enevo (which are built for municipal/hauler-scale deals) — sells to the facility's ops manager, not a city council.
- Do not name or reference the Schiphol contact or quote his email anywhere on the public site — that was a private conversation and he hasn't given permission to be named publicly (this mirrors the pilot agreement's own rule: no customer/contact is named publicly without written sign-off).
- Include a clear call to action: request a free 30-day pilot, with a contact form or mailto link.
- Keep the design clean and credible — this needs to read as a real early-stage hardware company, not a school project and not an overhyped startup. Confident but honest, matching the tone of the existing one-pager and pitch FAQ.

### Design & animation standard for this page (do not skip)

This site needs to look and move like a professional studio build, not a generic AI-generated template. Concretely:

- **Load the installed skills before writing any UI/animation code**: `web-design-engineer`, `frontend-design`, `improve-ui`, `rams`, `shadcn` (if the stack uses it), and Emil Kowalski's animation set (`emil-design-eng`, `animate`, `animation-vocabulary`, `improve-animations`, `find-animation-opportunities`). These are already installed under `.claude/skills/` — use them, don't default to generic output.
- **Use a real animation library**, not ad-hoc inline CSS for anything beyond a basic hover state:
  - Motion (`npm install motion`, import from `motion/react`) if this is a React/Vite build — good for hover/tap states, scroll-reveal (`whileInView`), and exit transitions.
  - GSAP (`npm install gsap` + `ScrollTrigger`) if the build is closer to plain HTML/JS or needs scroll-scrubbed/pinned sequences.
  - Read `animation-reference/gsap-motion-reference.md` at the repo root first for current install syntax, API patterns, easing choices, and duration guidelines — both libraries' APIs/licensing changed since 2024–2025 (GSAP and all its plugins, including ScrollTrigger and SplitText, are now fully free; Framer Motion was renamed to Motion), so don't rely on stale assumptions.
- **Inspiration reference for pacing/aggressiveness**: qclay.design, a heavily animation-driven agency site. If browser tooling is available in your environment, visit it directly and calibrate the pacing from what's actually there before building. If it isn't available, default to confident, punchy motion — durations in the 200–500ms range, purposeful easing (power2/power3 `.out` in GSAP, or `easeOut` in Motion), staggered reveals on scroll — not slow/floaty, and not gimmicky/bouncy. This is a hardware startup site, not a toy.
- **Restraint is part of "professional."** A handful of well-placed, well-timed moments (hero entrance, scroll-triggered section reveals, hover feedback on the CTA) reads as premium; animating every single element does not. Pick 2–4 signature moments rather than motion everywhere.
- **No fabrication applies to motion too** — no fake animated counters, no invented "X sensors deployed" ticker, nothing that implies traction or data that doesn't exist. Motion should serve the real content listed above, not manufacture false signal.
- **Respect `prefers-reduced-motion`** and keep performance in mind (animate `transform`/`opacity`, not layout properties) — a hardware company's site being janky undercuts the "credible" goal directly.

## Task 4 — Research (feeds Task 1–3, keep it scoped)

- Look up the actual current webhook payload schema for The Things Network v3 (or ChirpStack, pick one and be consistent) — needed for Task 2.
- Research real current pricing for the core BOM components (ultrasonic distance sensor module, LoRa MCU/radio module such as an STM32+SX1276 or a Heltec/RAK board, a Li-SOCl₂ battery with 5+ year rated life, small enclosure) — write actual sourced numbers with links into `Financials/unit-economics.md` in place of the current `$[ ]` placeholders. Note the source and date for each number.
- If time remains: verify the competitor pricing already cited in `Competitors/competitor-analysis.md` is still current (Bigbelly, Sensoneo, Enevo pricing) and update with sources if anything's changed.

## Priority if time runs out

Task 1 (security) > Task 2 (LoRaWAN audit) > Task 3 (webpage) > Task 4 (research). If you have to stop partway, stop after finishing a task cleanly rather than leaving one half-done, and say exactly where you stopped in `OVERNIGHT_SUMMARY.md`.
