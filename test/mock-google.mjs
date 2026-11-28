// A stand-in for Google's sign-in servers, for the tests: the three endpoints
// server/google.js talks to (account chooser, token exchange, signing keys),
// with Google's real checks (client secret, redirect URI, PKCE) and a key of
// its own. The server is pointed at it with BINSIGHT_GOOGLE_TEST_ISSUER, which
// it refuses in production.
//
// The "account chooser" doesn't ask anyone: it signs in as whatever account the
// test set with setAccount(), or answers "access_denied" (Cancel) when none is.
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

export const TEST_CLIENT_ID = 'binlet-test-client'
export const TEST_CLIENT_SECRET = 'binlet-test-secret-0123456789'

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')

export async function startMockGoogle() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const kid = `mock-${randomBytes(4).toString('hex')}`
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }
  const codes = new Map()
  let account = null
  // Lets a test break the ID token on purpose: (claims, header) =>
  // [claims, header, presented?]. With `presented`, the token is signed over
  // `claims` but carries `presented`: claims edited after signing.
  let tamper = (claims, header) => [claims, header]
  let issuer = ''

  function idToken(claims, header) {
    const [c, h, presented] = tamper(claims, header)
    const unsigned = `${b64(h)}.${b64(c)}`
    if (h.alg === 'none') return `${unsigned}.`
    const signature = sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')
    return `${b64(h)}.${b64(presented ?? c)}.${signature}`
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, issuer)
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }

    if (url.pathname === '/authorize') {
      const p = url.searchParams
      const back = new URL(p.get('redirect_uri'))
      back.searchParams.set('state', p.get('state') ?? '')
      if (!account) {
        back.searchParams.set('error', 'access_denied')
      } else {
        const code = randomBytes(16).toString('hex')
        codes.set(code, {
          clientId: p.get('client_id'),
          redirectUri: p.get('redirect_uri'),
          challenge: p.get('code_challenge'),
          method: p.get('code_challenge_method'),
          nonce: p.get('nonce'),
          account,
        })
        back.searchParams.set('code', code)
      }
      res.writeHead(302, { Location: back.toString() })
      return res.end()
    }

    if (url.pathname === '/token' && req.method === 'POST') {
      let raw = ''
      req.on('data', (d) => (raw += d))
      req.on('end', () => {
        const form = new URLSearchParams(raw)
        const entry = codes.get(form.get('code'))
        codes.delete(form.get('code')) // a code works once, as at Google
        const verifier = form.get('code_verifier') ?? ''
        const ok =
          entry &&
          form.get('grant_type') === 'authorization_code' &&
          form.get('client_id') === TEST_CLIENT_ID &&
          form.get('client_secret') === TEST_CLIENT_SECRET &&
          form.get('client_id') === entry.clientId &&
          form.get('redirect_uri') === entry.redirectUri &&
          entry.method === 'S256' &&
          createHash('sha256').update(verifier).digest('base64url') === entry.challenge
        if (!ok) return json(400, { error: 'invalid_grant', error_description: 'Bad Request' })
        const now = Math.floor(Date.now() / 1000)
        const claims = {
          iss: issuer,
          aud: TEST_CLIENT_ID,
          azp: TEST_CLIENT_ID,
          sub: `sub-${entry.account.email}`,
          email: entry.account.email,
          email_verified: entry.account.email_verified ?? true,
          name: entry.account.name ?? 'Test Person',
          ...(entry.account.hd && { hd: entry.account.hd }),
          nonce: entry.nonce,
          iat: now,
          exp: now + 3600,
        }
        json(200, {
          access_token: 'mock-access-token',
          token_type: 'Bearer',
          expires_in: 3599,
          id_token: idToken(claims, { alg: 'RS256', kid, typ: 'JWT' }),
        })
      })
      return
    }

    if (url.pathname === '/certs') return json(200, { keys: [jwk] }, { 'Cache-Control': 'public, max-age=3600' })

    json(404, { error: 'not_found' })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${server.address().port}`

  return {
    issuer,
    /** Who the next sign-in is: { email, name?, hd?, email_verified? }, or null to cancel. */
    setAccount(next) {
      account = next
    },
    setTamper(fn) {
      tamper = fn ?? ((claims, header) => [claims, header])
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
