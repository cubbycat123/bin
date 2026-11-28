# Security policy

Binlet takes readings from sensors over the public internet and shows them to
the crews who act on them, so a forged reading or a stolen login has real
consequences. Reports are welcome and taken seriously.

## Reporting a vulnerability

Please **don't open a public issue** for a security problem. Use GitHub's
private reporting instead: the repository's **Security** tab →
**Report a vulnerability**. Only the maintainer sees it.

Include what you found, how to reproduce it, and what an attacker could do with
it. You'll get an answer within 7 days, and a fix (or a plan for one) within
30 days for anything serious. Credit goes to you in the fix's notes unless you'd
rather stay anonymous.

Please test only against a copy you run yourself (`npm run dev`, see the
README), never against someone else's deployment, and don't access or change
data that isn't yours.

## Supported versions

Binlet is pre-release. Fixes go to the `main` branch; there are no older
release lines to patch.

## What's in place

The design is documented next to the code it protects. In short:

| Area | Protection | Where |
| --- | --- | --- |
| Database | Every query binds its values as parameters; no user input is ever concatenated into SQL. Tested with injection payloads in `test/http.test.js`. | `server/store.js` |
| Sensor uplinks | Shared secret required (constant-time compare), separate rate limits for valid and invalid callers, strict validation of every field, idempotent on retries. | `server/auth.js`, `server/ingest.js` |
| Sign-in | Google OpenID Connect with state, PKCE, nonce and RS256 signature checks; or per-role passwords with a failed-attempt lockout and slowed wrong answers. | `server/google.js`, `server/session.js` |
| Sessions | Signed, expiring, httpOnly, `SameSite=Strict` cookies; revoked server-side on logout; WebSocket closed when its session ends. | `server/session.js` |
| Roles | Crew logins can only see bins and mark them emptied; the server refuses supervisor actions with 403. | `server/index.js` |
| Cross-site attacks | Origin allowlist (CORS and WebSocket), JSON-only bodies (blocks form-based CSRF), no open redirects after sign-in. | `server/index.js` |
| Browser hardening | Content-Security-Policy with scripts from the site only, no framing, `nosniff`, HSTS over HTTPS, `no-store` on API answers. The public website ships the same headers in `_headers`. | `server/index.js`, `ad-website/vite.config.js` |
| Input hygiene | Length limits on every field; control characters and invisible direction marks refused (they forge log lines and disguise names). | `server/store.js`, `server/ingest.js` |
| Abuse | Request size and time limits, per-IP rate limits, a cap on open connections per session. | `server/index.js` |
| Secrets | Never committed (`.env` is ignored); the server refuses to start without them, or with weak ones in production. | `.env.example`, `server/auth.js` |
| Dependencies | `npm audit` runs in CI on every push; Dependabot proposes updates weekly. | `.github/` |

Known limitations are listed honestly under **Known gaps** in the README.
