// "Continue with Google", end to end against a real server process and a
// stand-in for Google (test/mock-google.mjs): the whole redirect dance, who is
// let in with which role, and every way a sign-in must be refused. Run with
// `npm test`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startMockGoogle, TEST_CLIENT_ID, TEST_CLIENT_SECRET } from './mock-google.mjs'
import { startServer, api, cleanUp, SUPERVISOR } from './server.mjs'

let mock, server
const googleEnv = (issuer, extra = {}) => ({
  BINSIGHT_GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
  BINSIGHT_GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
  BINSIGHT_GOOGLE_TEST_ISSUER: issuer,
  BINSIGHT_GOOGLE_SUPERVISORS: 'boss@example.org, jane.doe@gmail.com',
  BINSIGHT_GOOGLE_CREW: '@crew.example.org',
  ...extra,
})

before(async () => {
  mock = await startMockGoogle()
  server = startServer(googleEnv(mock.issuer))
  assert.ok(await server.ready, `server did not start:\n${server.output()}`)
})
after(async () => {
  server?.child.kill()
  await server?.exited
  await mock?.close()
  cleanUp()
})

const cookieFrom = (res, name) =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0] ?? null

/**
 * One whole sign-in as `account`, the way a browser does it: start, follow
 * Google's redirect back, finish. Returns the final redirect and cookies.
 * `meddle` can change the callback address before it's followed.
 */
async function signIn(account, { returnTo = '/', meddle = (url) => url, base = server.base } = {}) {
  mock.setAccount(account)
  const start = await fetch(`${base}/api/auth/google?returnTo=${encodeURIComponent(returnTo)}`, { redirect: 'manual' })
  assert.equal(start.status, 302, 'start redirects to Google')
  const oauthCookie = cookieFrom(start, 'binlet_oauth')
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' })
  const callback = meddle(new URL(atGoogle.headers.get('location')))
  const done = await fetch(callback, { redirect: 'manual', headers: oauthCookie ? { Cookie: oauthCookie } : {} })
  return {
    start,
    oauthCookie,
    status: done.status,
    location: done.headers.get('location'),
    session: cookieFrom(done, 'binlet_session'),
    setCookies: done.headers.getSetCookie(),
  }
}

const sessionOf = async (cookie) => (await api(server.base).call('GET', '/api/session', cookie)).body

test('the login screen is told Google sign-in is on', async () => {
  const res = await fetch(`${server.base}/api/auth/methods`)
  assert.deepEqual(await res.json(), { google: true, password: true })
})

test('starting a sign-in sends the browser to Google with PKCE, state and nonce', async () => {
  const start = await fetch(`${server.base}/api/auth/google?returnTo=/alerts`, { redirect: 'manual' })
  const to = new URL(start.headers.get('location'))
  assert.equal(to.origin + to.pathname, `${mock.issuer}/authorize`)
  const p = to.searchParams
  assert.equal(p.get('client_id'), TEST_CLIENT_ID)
  assert.equal(p.get('redirect_uri'), `${server.base}/api/auth/google/callback`)
  assert.equal(p.get('response_type'), 'code')
  assert.equal(p.get('scope'), 'openid email profile')
  assert.equal(p.get('code_challenge_method'), 'S256')
  assert.equal(p.get('prompt'), 'select_account')
  assert.ok(p.get('state').length >= 40 && p.get('nonce').length >= 40 && p.get('code_challenge').length >= 40)
  const cookie = start.headers.getSetCookie().find((c) => c.startsWith('binlet_oauth='))
  assert.match(cookie, /HttpOnly/i)
  assert.match(cookie, /SameSite=Lax/i)
  assert.match(cookie, /Path=\/api\/auth\/google\/callback/i)
  assert.doesNotMatch(cookie, new RegExp(p.get('state')), 'the cookie is sealed, not readable')
})

test('a listed supervisor signs in, lands on the page they asked for, and is named', async () => {
  const result = await signIn({ email: 'boss@example.org', name: 'Pat Boss' }, { returnTo: '/bins/bin-1?days=30' })
  assert.equal(result.status, 303)
  assert.equal(result.location, '/bins/bin-1?days=30')
  assert.ok(result.session, 'a session cookie is set')
  const session = result.setCookies.find((c) => c.startsWith('binlet_session='))
  assert.match(session, /HttpOnly/i)
  assert.match(session, /SameSite=Strict/i)
  assert.ok(result.setCookies.some((c) => /^binlet_oauth=;/.test(c)), 'the sign-in cookie is used up')
  const me = await sessionOf(result.session)
  assert.equal(me.role, 'supervisor')
  assert.deepEqual(me.user, { email: 'boss@example.org', name: 'Pat Boss', via: 'google' })
  // The person, not just "a supervisor", is who the server log names.
  const a = api(server.base)
  const bin = (await a.call('POST', '/api/bins', result.session, { name: 'Named bin', lat: 43.7, lng: -79.4 })).body
  await a.call('POST', `/api/bins/${bin.id}/collect`, result.session, {})
  assert.match(server.output(), new RegExp(`${bin.id} marked emptied by "boss@example.org"`))
})

test('a Google Workspace domain on the crew list signs in as crew', async () => {
  const result = await signIn({ email: 'sam@crew.example.org', hd: 'crew.example.org' })
  assert.equal((await sessionOf(result.session)).role, 'crew')
  const a = api(server.base)
  assert.equal((await a.call('POST', '/api/bins', result.session, { name: 'x', lat: 1, lng: 1 })).status, 403)
})

test("an address that only looks like the domain (no Workspace) isn't let in", async () => {
  // Anyone can create a personal Google account for any email address; only
  // the domain's own Workspace sets `hd`.
  const result = await signIn({ email: 'imposter@crew.example.org' })
  assert.equal(result.location, '/?auth_error=not-allowed')
  assert.equal(result.session, null)
})

test('Gmail addresses match with or without the dots', async () => {
  const result = await signIn({ email: 'janedoe@gmail.com' })
  assert.equal((await sessionOf(result.session)).role, 'supervisor')
})

test('anyone not on a list is turned away, with the reason', async () => {
  const result = await signIn({ email: 'stranger@example.com' }, { returnTo: '/map' })
  assert.equal(result.status, 303)
  assert.equal(result.location, '/map?auth_error=not-allowed')
  assert.equal(result.session, null)
  assert.match(server.output(), /"stranger@example\.com" is not on the Google allowlist/)
})

test('Cancel on Google comes back to the login screen saying so', async () => {
  const result = await signIn(null)
  assert.equal(result.location, '/?auth_error=cancelled')
})

test('an unverified email address is refused', async () => {
  const result = await signIn({ email: 'boss@example.org', email_verified: false })
  assert.equal(result.location, '/?auth_error=unverified')
  assert.equal(result.session, null)
})

test("a sign-in finished in another browser (no cookie) or with someone else's state is refused", async () => {
  mock.setAccount({ email: 'boss@example.org' })
  const start = await fetch(`${server.base}/api/auth/google`, { redirect: 'manual' })
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' })
  const noCookie = await fetch(atGoogle.headers.get('location'), { redirect: 'manual' })
  assert.equal(noCookie.headers.get('location'), '/?auth_error=expired')
  assert.equal(cookieFrom(noCookie, 'binlet_session'), null)

  const swapped = await signIn({ email: 'boss@example.org' }, {
    meddle: (url) => {
      url.searchParams.set('state', 'an-attackers-state-value-that-does-not-match')
      return url
    },
  })
  assert.equal(swapped.location, '/?auth_error=expired')
  assert.equal(swapped.session, null)
})

test('ID tokens that are forged, replayed or meant for another app are refused', async () => {
  const cases = {
    'signature stripped (alg none)': (c, h) => [c, { ...h, alg: 'none' }],
    'signed with a shared secret instead (HS256)': (c, h) => [c, { ...h, alg: 'HS256' }],
    // A stranger's real token, edited to say it's the boss: the signature no longer fits.
    'claims edited after signing': (c, h) => [c, h, { ...c, email: 'boss@example.org' }],
    'another app': (c, h) => [{ ...c, aud: 'some-other-client' }, h],
    'another issuer': (c, h) => [{ ...c, iss: 'https://evil.example' }, h],
    'expired': (c, h) => [{ ...c, exp: Math.floor(Date.now() / 1000) - 3600 }, h],
    'nonce from another sign-in': (c, h) => [{ ...c, nonce: 'replayed-nonce' }, h],
    'unknown signing key': (c, h) => [c, { ...h, kid: 'not-a-google-key' }],
  }
  try {
    for (const [label, tamper] of Object.entries(cases)) {
      mock.setTamper(tamper)
      const result = await signIn({ email: label === 'claims edited after signing' ? 'stranger@example.com' : 'boss@example.org' })
      assert.equal(result.location, '/?auth_error=failed', label)
      assert.equal(result.session, null, label)
    }
  } finally {
    mock.setTamper(null)
  }
})

test('the return address can only be a page of this app (no open redirect)', async () => {
  for (const evil of ['//evil.example/x', 'https://evil.example', '/\\evil.example', '/api/bins', 'javascript:alert(1)']) {
    const result = await signIn({ email: 'boss@example.org' }, { returnTo: evil })
    assert.equal(result.location, '/', evil)
  }
})

test('Google sign-in alone is enough: no supervisor password needed', async () => {
  const only = startServer(googleEnv(mock.issuer, { BINSIGHT_DASHBOARD_SECRET: '', BINSIGHT_CREW_SECRET: '' }))
  try {
    assert.ok(await only.ready, only.output())
    assert.deepEqual(await (await fetch(`${only.base}/api/auth/methods`)).json(), { google: true, password: false })
    assert.equal((await api(only.base).login(SUPERVISOR)).status, 404, 'password sign-in is off')
    const result = await signIn({ email: 'boss@example.org' }, { base: only.base })
    assert.equal((await api(only.base).call('GET', '/api/session', result.session)).body.role, 'supervisor')
  } finally {
    only.child.kill()
    await only.exited
  }
})

test('half-done or unsafe Google settings stop the server from starting', async () => {
  const cases = [
    ['a client ID without its secret', { BINSIGHT_GOOGLE_CLIENT_SECRET: '' }],
    ['nobody on either list', { BINSIGHT_GOOGLE_SUPERVISORS: '', BINSIGHT_GOOGLE_CREW: '' }],
    ['a list entry that is not an address', { BINSIGHT_GOOGLE_SUPERVISORS: 'not an email' }],
    ['the test stand-in in production', { NODE_ENV: 'production', BINSIGHT_PUBLIC_URL: 'https://app.example.org' }],
    ['production without a public address', { NODE_ENV: 'production', BINSIGHT_GOOGLE_TEST_ISSUER: '', BINSIGHT_GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com' }],
    ['no supervisor sign-in at all', { BINSIGHT_DASHBOARD_SECRET: '', BINSIGHT_GOOGLE_SUPERVISORS: '' }],
  ]
  for (const [label, env] of cases) {
    const bad = startServer(googleEnv(mock.issuer, env))
    assert.equal(await bad.exited, 1, label)
  }
})
