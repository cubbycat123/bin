// "Continue with Google": each person signs in with their own Google account
// instead of a shared password, and only the accounts a supervisor listed get
// in. Optional; on when BINSIGHT_GOOGLE_CLIENT_ID and _SECRET are set.
//
// The flow is OpenID Connect's authorization code flow, run on the server, the
// way Google recommends for a web app with a backend:
//
//   1. GET /api/auth/google            this file makes a fresh `state`, `nonce`
//                                      and PKCE verifier, seals them in a short-
//                                      lived cookie, and sends the browser to
//                                      Google's account chooser.
//   2. Google -> GET /api/auth/google/callback?code&state
//                                      the state must match the cookie (so
//                                      nobody can finish a sign-in someone else
//                                      started), the code is exchanged with
//                                      Google directly, server to server, with
//                                      the client secret and the PKCE verifier,
//   3. and the ID token that comes back is checked here: Google's signature
//      (RS256 against Google's published keys, nothing else accepted), issuer,
//      audience, expiry, the nonce from step 1, and a verified email address.
//   4. The email (or the Google Workspace domain) must be on the allowlist; its
//      role comes from which list it is on. Then the usual session cookie is
//      issued (server/session.js), carrying who signed in.
//
// No Google script runs in the page and no Google token reaches the browser:
// the page only ever sees our own httpOnly session cookie, and the strict
// Content-Security-Policy stays as it is.

import { createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'
import { IS_PRODUCTION } from './env.js'

const env = (name) => (process.env[name] ?? '').trim()

const CLIENT_ID = env('BINSIGHT_GOOGLE_CLIENT_ID')
const CLIENT_SECRET = env('BINSIGHT_GOOGLE_CLIENT_SECRET')
const PUBLIC_URL = env('BINSIGHT_PUBLIC_URL').replace(/\/+$/, '')
export const CALLBACK_PATH = '/api/auth/google/callback'

// For the automated tests only: a stand-in for Google on this machine
// (test/mock-google.mjs). Refused in production, where it would let whoever
// runs that server decide who signs in.
const TEST_ISSUER = env('BINSIGHT_GOOGLE_TEST_ISSUER').replace(/\/+$/, '')

const PROVIDER = TEST_ISSUER
  ? {
      authorize: `${TEST_ISSUER}/authorize`,
      token: `${TEST_ISSUER}/token`,
      jwks: `${TEST_ISSUER}/certs`,
      issuers: [TEST_ISSUER],
    }
  : {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      jwks: 'https://www.googleapis.com/oauth2/v3/certs',
      // Google's documented issuer values; both appear in practice.
      issuers: ['https://accounts.google.com', 'accounts.google.com'],
    }

const HTTP_TIMEOUT_MS = 10 * 1000
const CLOCK_SKEW_S = 60
// A sign-in that hasn't come back from Google in this long is abandoned.
export const SIGN_IN_WINDOW_MS = 10 * 60 * 1000

export const googleEnabled = () => Boolean(CLIENT_ID && CLIENT_SECRET)

// --- who may sign in -------------------------------------------------------
//
// BINSIGHT_GOOGLE_SUPERVISORS and BINSIGHT_GOOGLE_CREW: comma-separated lists
// of email addresses, or "@example.org" for everyone in that Google Workspace
// domain. Someone on both lists is a supervisor.

function parseList(name) {
  const entries = env(name)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  const emails = new Set()
  const domains = new Set()
  for (const entry of entries) {
    if (/^@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(entry)) domains.add(entry.slice(1))
    else if (/^[^\s@,]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(entry)) emails.add(canonicalEmail(entry))
    else return { error: `"${entry}" in ${name} is neither an email address nor an @domain` }
  }
  return { emails, domains }
}

/**
 * Gmail ignores dots in the part before the @ (j.smith@gmail.com is
 * jsmith@gmail.com), so a supervisor typing the address either way must match
 * what Google reports. Other providers' addresses are compared as written.
 */
function canonicalEmail(email) {
  const lower = email.toLowerCase()
  const at = lower.lastIndexOf('@')
  const local = lower.slice(0, at)
  const domain = lower.slice(at + 1)
  if (domain === 'gmail.com' || domain === 'googlemail.com') return `${local.replace(/\./g, '')}@gmail.com`
  return lower
}

const SUPERVISORS = parseList('BINSIGHT_GOOGLE_SUPERVISORS')
const CREW = parseList('BINSIGHT_GOOGLE_CREW')

function listed(list, claims) {
  if (list.emails.has(canonicalEmail(claims.email))) return true
  // A domain entry is checked against `hd`, the Workspace domain Google vouches
  // for, never the email's ending: anyone can make a personal Google account
  // under any email address, but only the domain's own Workspace sets `hd`.
  return typeof claims.hd === 'string' && list.domains.has(claims.hd.toLowerCase())
}

/** The role a verified Google account gets: 'supervisor', 'crew', or null (not allowed). */
export function roleFor(claims) {
  if (listed(SUPERVISORS, claims)) return 'supervisor'
  if (listed(CREW, claims)) return 'crew'
  return null
}

/** Whether any account at all could sign in as a supervisor this way. */
export const googleHasSupervisors = () =>
  googleEnabled() && !SUPERVISORS.error && (SUPERVISORS.emails.size > 0 || SUPERVISORS.domains.size > 0)

/**
 * Fail-loud startup check, same as the other secrets: a half-configured Google
 * sign-in is refused at boot, not discovered by the first person locked out.
 */
export function requireGoogleConfig() {
  const fail = (message) => {
    console.error(`\n[google] ${message} — refusing to start.\n  See "Sign in with Google" in README.md.\n`)
    process.exit(1)
  }
  if (TEST_ISSUER && IS_PRODUCTION) fail('BINSIGHT_GOOGLE_TEST_ISSUER is for the automated tests and must not be set in production')
  if (Boolean(CLIENT_ID) !== Boolean(CLIENT_SECRET)) {
    fail('Set both BINSIGHT_GOOGLE_CLIENT_ID and BINSIGHT_GOOGLE_CLIENT_SECRET, or neither')
  }
  if (!googleEnabled()) return
  if (!TEST_ISSUER && !/\.apps\.googleusercontent\.com$/.test(CLIENT_ID)) {
    fail('BINSIGHT_GOOGLE_CLIENT_ID should end in .apps.googleusercontent.com (copy the "Client ID", not the project ID)')
  }
  for (const list of [SUPERVISORS, CREW]) if (list.error) fail(list.error)
  if (SUPERVISORS.emails.size + SUPERVISORS.domains.size + CREW.emails.size + CREW.domains.size === 0) {
    fail('Google sign-in is on but nobody is allowed in: list accounts in BINSIGHT_GOOGLE_SUPERVISORS and/or BINSIGHT_GOOGLE_CREW')
  }
  if (PUBLIC_URL) {
    let url
    try {
      url = new URL(PUBLIC_URL)
    } catch {
      fail(`BINSIGHT_PUBLIC_URL "${PUBLIC_URL}" is not a web address`)
    }
    if (url.pathname !== '/' || url.search || url.hash) fail('BINSIGHT_PUBLIC_URL is just the address, e.g. https://app.example.org (no path)')
    if (IS_PRODUCTION && url.protocol !== 'https:') fail('BINSIGHT_PUBLIC_URL must start with https:// in production')
  } else if (IS_PRODUCTION) {
    fail('Set BINSIGHT_PUBLIC_URL to the address people open the dashboard at (e.g. https://app.example.org): Google sends them back there')
  }
}

/** The origin Google sends people back to, if one is configured. */
export const publicOrigin = () => (PUBLIC_URL ? new URL(PUBLIC_URL).origin : null)

/** For the startup banner: the redirect URI to register in the Google console. */
export const redirectUriNote = () =>
  PUBLIC_URL ? `redirect URI ${PUBLIC_URL}${CALLBACK_PATH}` : `redirect URI <the address you open>${CALLBACK_PATH}`

/**
 * Where Google sends the browser back to. Must match an "Authorized redirect
 * URI" in the Google Cloud console exactly. Configured (BINSIGHT_PUBLIC_URL)
 * or, outside production, the address this request came in on, which under
 * `npm run dev` is the Vite server at http://localhost:5173.
 */
export function redirectUri(req) {
  const origin = PUBLIC_URL || `${req.protocol}://${req.get('host')}`
  return `${origin}${CALLBACK_PATH}`
}

// --- the short-lived sign-in cookie -----------------------------------------
//
// Holds state, nonce, PKCE verifier and where to return, between leaving for
// Google and coming back. Sealed with AES-256-GCM under a key made at boot:
// unreadable and tamper-proof to the browser, and void after a restart (the
// person just tries again).

const sealKey = randomBytes(32)

export function seal(value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', sealKey, iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

export function unseal(text) {
  try {
    const raw = Buffer.from(String(text), 'base64url')
    if (raw.length < 29) return null
    const decipher = createDecipheriv('aes-256-gcm', sealKey, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'))
  } catch {
    return null
  }
}

const token = () => randomBytes(32).toString('base64url')

/** Fresh secrets for one sign-in attempt. */
export function newSignIn(returnTo) {
  return { state: token(), nonce: token(), verifier: token(), returnTo, exp: Date.now() + SIGN_IN_WINDOW_MS }
}

/** The Google address that starts a sign-in. */
export function authorizeUrl(req, signIn) {
  const url = new URL(PROVIDER.authorize)
  url.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state: signIn.state,
    nonce: signIn.nonce,
    code_challenge: createHash('sha256').update(signIn.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Always show the account chooser: on a shared phone or tablet, the
    // account the browser last used is often somebody else's.
    prompt: 'select_account',
  }).toString()
  return url.toString()
}

export function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

// --- talking to Google -------------------------------------------------------

export class GoogleError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'GoogleError'
    this.code = code // 'unverified' | 'failed'
  }
}

/**
 * Finish a sign-in: trade the code for tokens, check the ID token, and return
 * its claims ({ sub, email, name, hd, ... }). Throws GoogleError.
 */
export async function finishSignIn(req, { code, signIn }) {
  let res
  try {
    res = await fetch(PROVIDER.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: redirectUri(req),
        code_verifier: signIn.verifier,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GoogleError('failed', `couldn't reach Google's token endpoint (${err.name})`)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok || typeof body.id_token !== 'string') {
    // Google's error codes (invalid_grant, redirect_uri_mismatch, ...) say what's
    // misconfigured and contain nothing secret.
    throw new GoogleError('failed', `token exchange refused: HTTP ${res.status} ${body.error ?? ''} ${body.error_description ?? ''}`.trim())
  }
  const claims = await verifyIdToken(body.id_token, signIn.nonce)
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw new GoogleError('unverified', `${claims.email} has not verified its email address`)
  }
  return claims
}

// Google's signing keys rotate; they're fetched as needed and kept for as long
// as Google's Cache-Control says.
let keys = new Map() // kid -> KeyObject
let keysExpire = 0
let keysFetchedAt = 0

async function signingKey(kid) {
  const now = Date.now()
  // A key we don't know yet means Google rotated: refetch, but no more than
  // once a minute so a flood of forged tokens can't make us hammer Google.
  if (!keys.has(kid) || now >= keysExpire) {
    if (now - keysFetchedAt > 60 * 1000 || now >= keysExpire) await fetchKeys()
  }
  const key = keys.get(kid)
  if (!key) throw new GoogleError('failed', `ID token signed with an unknown key (${kid})`)
  return key
}

async function fetchKeys() {
  keysFetchedAt = Date.now()
  let res
  try {
    res = await fetch(PROVIDER.jwks, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
  } catch (err) {
    throw new GoogleError('failed', `couldn't fetch Google's signing keys (${err.name})`)
  }
  if (!res.ok) throw new GoogleError('failed', `couldn't fetch Google's signing keys: HTTP ${res.status}`)
  const { keys: list = [] } = await res.json()
  const next = new Map()
  for (const jwk of list) {
    if (jwk.kty !== 'RSA' || typeof jwk.kid !== 'string') continue
    try {
      next.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }))
    } catch {
      // skip a key Node can't read
    }
  }
  keys = next
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1])
  keysExpire = Date.now() + (Number.isFinite(maxAge) && maxAge > 0 ? Math.min(maxAge, 24 * 3600) : 3600) * 1000
}

const decodePart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

/** Check an ID token's signature and claims; return the claims. Throws GoogleError. */
export async function verifyIdToken(idToken, nonce) {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new GoogleError('failed', 'ID token is not a JWT')
  let header
  let claims
  try {
    header = decodePart(parts[0])
    claims = decodePart(parts[1])
  } catch {
    throw new GoogleError('failed', 'ID token is not readable')
  }
  // Only RS256. Accepting whatever the token's header names is the classic
  // JWT hole: "alg: none", or HS256 "signed" with the public key.
  if (header.alg !== 'RS256') throw new GoogleError('failed', `ID token uses ${header.alg}, expected RS256`)
  const key = await signingKey(header.kid)
  const signed = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))
  if (!signed) throw new GoogleError('failed', 'ID token signature does not verify')

  const now = Math.floor(Date.now() / 1000)
  if (!PROVIDER.issuers.includes(claims.iss)) throw new GoogleError('failed', `ID token issuer is ${claims.iss}`)
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audiences.includes(CLIENT_ID)) throw new GoogleError('failed', 'ID token is for a different app')
  if (audiences.length > 1 && claims.azp !== CLIENT_ID) throw new GoogleError('failed', 'ID token is for a different app')
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < now) throw new GoogleError('failed', 'ID token has expired')
  if (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_S > now) throw new GoogleError('failed', 'ID token is from the future')
  if (!sameSecret(claims.nonce, nonce)) throw new GoogleError('failed', 'ID token nonce does not match this sign-in')
  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string') {
    throw new GoogleError('failed', 'ID token has no account or email (is the "email" scope allowed?)')
  }
  return claims
}
