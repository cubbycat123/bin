// Shared-secret authentication for the uplink endpoint.
//
// /api/uplink is the one route a stranger on the internet is expected to
// call, which makes it the one route that has to prove who's calling. Without
// this, anyone who learns the URL can inject readings for any provisioned
// deviceId — empty a bin that's overflowing, or fill one that isn't, and the
// crew gets dispatched on a lie.
//
// The secret is a static header rather than a signature because that's what
// LoRaWAN network servers actually support: TTN and ChirpStack both let you
// attach fixed custom headers to a webhook, and neither will HMAC a body for
// you. Same reason it's checked here in the HTTP layer and not inside
// receiveUplink() — an MQTT subscriber would authenticate completely
// differently (broker credentials + TLS client cert) while sharing all of the
// ingest logic underneath.

import { createHash, timingSafeEqual } from 'node:crypto'
import { IS_PRODUCTION } from './env.js'

const ENV_VAR = 'BINSIGHT_UPLINK_SECRET'
const HEADER = 'x-uplink-secret'
const MIN_LENGTH = 16

/**
 * Fail-loud startup check. Called before the server binds a port: a backend
 * that silently accepted anonymous uplinks because someone forgot an env var
 * is worse than one that refuses to boot.
 */
export function requireUplinkSecret() {
  const secret = (process.env[ENV_VAR] ?? '').trim()

  if (!secret) {
    console.error(
      `\n[auth] ${ENV_VAR} is not set — refusing to start.\n\n` +
        '  /api/uplink accepts sensor readings from the public internet and must\n' +
        '  not run unauthenticated. Generate a secret and put it in .env:\n\n' +
        '    node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"\n\n' +
        `  Then add   ${ENV_VAR}=<that value>   to .env (see .env.example).\n`,
    )
    process.exit(1)
  }

  if (secret.length < MIN_LENGTH) {
    const message =
      `${ENV_VAR} is only ${secret.length} characters. Use at least ` +
      `${MIN_LENGTH} — this is a bearer credential, not a password someone types.`
    // Strict where it counts: a guessable uplink secret lets anyone on the
    // internet inject readings, so production refuses to run with one.
    if (IS_PRODUCTION) {
      console.error(`\n[auth] ${message}\n  Refusing to start with NODE_ENV=production.\n`)
      process.exit(1)
    }
    console.warn(`[auth] ${message} (allowed outside production)`)
  }

  return secret
}

/**
 * Constant-time string compare. Hashing both sides first means the comparison
 * always runs over two 32-byte buffers, so neither the length nor the content
 * of the real secret leaks through timing (timingSafeEqual throws outright on
 * a length mismatch, which would otherwise be the leak).
 */
function secretsMatch(provided, expected) {
  const a = createHash('sha256').update(String(provided), 'utf8').digest()
  const b = createHash('sha256').update(String(expected), 'utf8').digest()
  return timingSafeEqual(a, b)
}

function presentedSecret(req) {
  const header = req.get(HEADER)
  if (header) return header.trim()

  // Also accept `Authorization: Bearer <secret>` — some network servers only
  // expose that field rather than arbitrary custom headers.
  const auth = req.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
  return match ? match[1].trim() : ''
}

/** True if the request carries the right shared secret. No side effects, so a
 * rate limiter can use it to tell real sensors from everyone else. */
export function hasValidUplinkSecret(req) {
  const expected = process.env[ENV_VAR] ?? ''
  const provided = presentedSecret(req)
  return Boolean(provided) && secretsMatch(provided, expected)
}

/** Express middleware: 401 unless the caller presents the shared secret. */
export function requireUplinkAuth(req, res, next) {
  if (!hasValidUplinkSecret(req)) {
    return res.status(401).json({
      error: `unauthorized — send the shared secret in the ${HEADER} header`,
    })
  }

  next()
}

export { HEADER as UPLINK_SECRET_HEADER, ENV_VAR as UPLINK_SECRET_ENV }
