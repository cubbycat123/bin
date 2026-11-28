// End-to-end checks against a real server process: logins and roles, logout,
// session expiry, WebSocket origin checks, rate limits, security headers.
// Uses throwaway secrets and a throwaway database — never your .env values or
// data. Run with `npm test`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { startServer, api, cleanUp, SUPERVISOR, CREW, UPLINK, DEV_ORIGIN, sleep } from './server.mjs'

function openSocket(port, cookie, origin = DEV_ORIGIN) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`, { headers: { Cookie: cookie, Origin: origin } })
    const out = { ws, opened: false, rejected: null, closeCode: null }
    ws.once('message', () => {
      out.opened = true
      resolve(out)
    })
    ws.once('unexpected-response', (_, res) => {
      out.rejected = res.statusCode
      resolve(out)
    })
    ws.on('close', (code) => (out.closeCode = code))
    ws.on('error', () => {})
  })
}

let server, a
before(async () => {
  server = startServer()
  assert.ok(await server.ready, `server did not start:\n${server.output()}`)
  a = api(server.base)
})
after(async () => {
  server?.child.kill()
  await server?.exited
  cleanUp()
})

test('security headers on every response', async () => {
  const res = await fetch(`${server.base}/`)
  const csp = res.headers.get('content-security-policy')
  assert.match(csp, /frame-ancestors 'none'/)
  assert.match(csp, /script-src 'self'(;|$)/)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-powered-by'), null)
})

test('a missing file is a 404, not the app page served in its place', async () => {
  const res = await fetch(`${server.base}/assets/MapView-gone1234.js`)
  assert.equal(res.status, 404)
  assert.doesNotMatch(res.headers.get('content-type'), /html/)
})

test('each password logs in as its role', async () => {
  const sup = await a.login(SUPERVISOR)
  assert.equal(sup.body.role, 'supervisor')
  assert.match(sup.setCookie, /HttpOnly/i)
  assert.match(sup.setCookie, /SameSite=Strict/i)
  assert.equal((await a.call('GET', '/api/session', sup.cookie)).body.role, 'supervisor')
  assert.equal((await a.login(CREW)).body.role, 'crew')
  assert.equal((await a.login('wrong-password')).status, 401)
})

test('crew can work the list but not change the fleet', async () => {
  const sup = await a.login(SUPERVISOR)
  const crew = await a.login(CREW)
  const bin = (await a.call('POST', '/api/bins', sup.cookie, { name: 'Role bin', lat: 43.7, lng: -79.4, deviceId: 'SN-ROLE' })).body
  assert.equal((await a.call('GET', '/api/bins', crew.cookie)).status, 200)
  assert.equal((await a.call('POST', `/api/bins/${bin.id}/collect`, crew.cookie, {})).status, 200)
  assert.equal((await a.call('POST', '/api/bins', crew.cookie, { name: 'x', lat: 1, lng: 1 })).status, 403)
  assert.equal((await a.call('DELETE', `/api/bins/${bin.id}`, crew.cookie)).status, 403)
  assert.equal((await a.call('POST', '/api/simulations', crew.cookie, { count: 1 })).status, 403)
  assert.equal((await a.call('DELETE', '/api/bins/bin-unknown', sup.cookie)).status, 404)
  // A tap on a bin removed a moment ago: the phone shows this reason as-is.
  assert.equal((await a.call('DELETE', `/api/bins/${bin.id}`, sup.cookie)).status, 204)
  const late = await a.call('POST', `/api/bins/${bin.id}/collect`, crew.cookie, {})
  assert.equal(late.status, 404)
  assert.match(late.body.error, /no longer registered/)
})

test('logout ends the session on the server and closes its live connection', async () => {
  const keep = await a.login(SUPERVISOR)
  const victim = await a.login(SUPERVISOR)
  const socket = await openSocket(server.port, victim.cookie)
  assert.ok(socket.opened)
  await a.call('POST', '/api/logout', victim.cookie, {})
  await sleep(200)
  assert.equal((await a.call('GET', '/api/session', victim.cookie)).status, 401, 'copied cookie must stop working')
  assert.equal(socket.closeCode, 4401)
  assert.equal((await a.call('GET', '/api/session', keep.cookie)).status, 200, 'other sessions unaffected')
})

test('WebSocket checks Origin and session before the handshake', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  assert.equal((await openSocket(server.port, cookie, 'http://evil.example')).rejected, 403)
  assert.equal((await openSocket(server.port, '')).rejected, 401)
  const same = await openSocket(server.port, cookie, server.base) // the site's own origin
  assert.ok(same.opened)
  same.ws.close()
})

test('cross-origin writes are refused', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const res = await a.call('POST', '/api/bins', cookie, { name: 'x', lat: 1, lng: 1 }, { Origin: 'http://evil.example' })
  assert.equal(res.status, 403)
})

test('junk uplinks are limited without starving real sensors', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  await a.call('POST', '/api/bins', cookie, { name: 'Flood bin', lat: 43.7, lng: -79.4, deviceId: 'SN-FLOOD' })
  const junk = []
  for (let i = 0; i < 25; i++) junk.push(await a.uplink({}, 'wrong-secret-wrong-secret'))
  assert.ok(junk.includes(429), 'junk should eventually be limited')
  assert.equal(await a.uplink({ deviceId: 'SN-FLOOD', fillPercentage: 30, fCnt: 1 }), 200)
})

test('The Things Network webhooks are accepted at the same endpoint', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const bin = (await a.call('POST', '/api/bins', cookie, { name: 'TTN bin', lat: 43.7, lng: -79.4, deviceId: 'A84041000181C0DE' })).body
  const ttn = (fCnt, fill, devEui = 'A84041000181C0DE', key = UPLINK) =>
    fetch(`${server.base}/api/uplink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Uplink-Secret': key },
      body: JSON.stringify({
        end_device_ids: { device_id: 'eui-a84041000181c0de', dev_eui: devEui },
        uplink_message: { ...(fCnt != null && { f_cnt: fCnt }), decoded_payload: { fillPercentage: fill, batteryPercentage: 77 } },
      }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))

  assert.equal((await ttn(null, 64)).status, 200) // first frame after a join: TTN omits f_cnt 0
  assert.equal((await ttn(null, 64)).body.status, 'duplicate', 'a retried frame 0 is still caught')
  assert.equal((await ttn(1, 66)).body.status, 'accepted')
  const live = (await a.call('GET', '/api/bins', cookie)).body.find((b) => b.id === bin.id)
  assert.equal(live.fillPercentage, 66)
  assert.equal(live.batteryPercentage, 77)

  // Not usable, but still a 2xx so TTN doesn't pause the webhook for every sensor.
  const stranger = await ttn(1, 50, '0000000000000001')
  assert.deepEqual([stranger.status, stranger.body.status], [202, 'ignored'])
  const broken = await ttn(2, '')
  assert.deepEqual([broken.status, broken.body.status], [202, 'ignored'])
  // 401, or 429 once the junk test above has used up this address's allowance.
  assert.ok([401, 429].includes((await ttn(3, 70, undefined, 'wrong-secret-wrong-secret')).status), 'the secret is still required')
})

test('history reports counts and can be fetched in full', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const bin = (await a.call('POST', '/api/bins', cookie, { name: 'History bin', lat: 43.7, lng: -79.4, deviceId: 'SN-HIST' })).body
  await a.uplink({ deviceId: 'SN-HIST', fillPercentage: 80, fCnt: 1 })
  await a.call('POST', `/api/bins/${bin.id}/collect`, cookie, {})
  const chart = (await a.call('GET', `/api/bins/${bin.id}/history?days=7`, cookie)).body
  assert.deepEqual([chart.readings, chart.collections, chart.complete, chart.points.length], [2, 1, true, 2])
  const full = (await a.call('GET', `/api/bins/${bin.id}/history?days=7&full=1`, cookie)).body
  assert.equal(full.points.length, 2)
})

test('only failed logins count toward the lockout', async () => {
  const other = startServer() // own limiter state
  try {
    assert.ok(await other.ready)
    const b = api(other.base)
    for (let i = 0; i < 12; i++) assert.equal((await b.login(SUPERVISOR)).status, 200)
    const wrong = []
    for (let i = 0; i < 11; i++) wrong.push((await b.login('nope')).status)
    assert.deepEqual(wrong.slice(0, 10), Array(10).fill(401))
    assert.equal(wrong[10], 429)
  } finally {
    other.child.kill()
  }
})

test('an open live connection is closed when its session expires', async () => {
  const short = startServer({ BINSIGHT_SESSION_TTL_MS: '1500' })
  try {
    assert.ok(await short.ready)
    const { cookie } = await api(short.base).login(SUPERVISOR)
    const socket = await openSocket(short.port, cookie)
    assert.ok(socket.opened)
    await sleep(2000)
    assert.equal(socket.closeCode, 4401)
    assert.equal((await api(short.base).call('GET', '/api/session', cookie)).status, 401)
  } finally {
    short.child.kill()
  }
})

test('behind a declared proxy, HTTPS logins get a Secure cookie', async () => {
  const proxied = startServer({ BINSIGHT_TRUST_PROXY: '1' })
  try {
    assert.ok(await proxied.ready)
    const res = await api(proxied.base).login(SUPERVISOR, { 'X-Forwarded-Proto': 'https' })
    assert.match(res.setCookie, /;\s*Secure/i)
    assert.ok(res.headers.get('strict-transport-security'))
  } finally {
    proxied.child.kill()
  }
})

test('demo bins are off in production unless enabled', async () => {
  const prod = startServer({ NODE_ENV: 'production' })
  try {
    assert.ok(await prod.ready)
    const p = api(prod.base, prod.base) // the site's own address: production trusts nothing else by default
    const { cookie, body } = await p.login(SUPERVISOR)
    assert.equal(body.simulation, false)
    const refused = await p.call('POST', '/api/simulations', cookie, { count: 1 })
    assert.equal(refused.status, 403)
    assert.match(refused.body.error, /turned off/)
    // The local dev server's address is only trusted outside production.
    assert.equal((await api(prod.base).login(SUPERVISOR)).status, 403)
  } finally {
    prod.child.kill()
  }
  const { cookie, body } = await a.login(SUPERVISOR) // NODE_ENV=test: allowed
  assert.equal(body.simulation, true)
  assert.equal((await a.call('POST', '/api/simulations', cookie, { count: 2 })).status, 201)
  const names = (await a.call('GET', '/api/bins', cookie)).body.filter((x) => x.simulated).map((x) => x.name)
  assert.deepEqual(names.sort(), ['Demo bin 1', 'Demo bin 2'])
})

test('a password pasted with a space around it still works; a huge one is just wrong', async () => {
  assert.equal((await a.login(`  ${SUPERVISOR}\n`)).body.role, 'supervisor')
  assert.equal((await a.login('x'.repeat(5000))).status, 401)
})

test('signing in again retires the session the browser had', async () => {
  const first = await a.login(SUPERVISOR)
  const second = await a.login(SUPERVISOR, { Cookie: first.cookie })
  assert.equal(second.status, 200)
  assert.equal((await a.call('GET', '/api/session', first.cookie)).status, 401, 'the old cookie stops working')
  assert.equal((await a.call('GET', '/api/session', second.cookie)).status, 200)
})

test('the login screen can ask which sign-in methods exist', async () => {
  const res = await fetch(`${server.base}/api/auth/methods`)
  assert.deepEqual(await res.json(), { google: false, password: true })
  // Google isn't set up here: starting it says so instead of failing oddly.
  const google = await fetch(`${server.base}/api/auth/google?returnTo=/map`, { redirect: 'manual' })
  assert.equal(google.status, 303)
  assert.equal(google.headers.get('location'), '/map?auth_error=unavailable')
})

test('malformed requests get a clear 4xx, not a 500', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const big = await fetch(`${server.base}/api/bins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: DEV_ORIGIN, Cookie: cookie },
    body: JSON.stringify({ name: 'x'.repeat(100 * 1024), lat: 1, lng: 1 }),
  })
  assert.equal(big.status, 413)
  const form = await fetch(`${server.base}/api/bins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: 'name=x&lat=1&lng=1',
  })
  assert.equal(form.status, 415, 'non-JSON bodies are refused')
  const beacon = await fetch(`${server.base}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })
  assert.equal(beacon.status, 415)
  const broken = await fetch(`${server.base}/api/bins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: DEV_ORIGIN, Cookie: cookie },
    body: '{"name": ',
  })
  assert.equal(broken.status, 400)
  const missing = await fetch(`${server.base}/api/no-such-thing`)
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type'), /json/)
  assert.equal(missing.headers.get('cache-control'), 'no-store')
  // What a browser sends for a POST with no body: Content-Length 0, no type.
  const empty = await fetch(`${server.base}/api/logout`, { method: 'POST', headers: { 'Content-Length': '0', Cookie: cookie } })
  assert.equal(empty.status, 200, 'a body-less POST (Log out) still works')
  assert.equal((await a.call('GET', '/api/session', cookie)).status, 401, 'and really logged out')
  assert.doesNotMatch(server.output(), /unhandled error/, 'none of these should reach the catch-all')
})

test('provisioning refuses hidden characters and spaced-out serials', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const bidi = await a.call('POST', '/api/bins', cookie, { name: 'Main St‮', lat: 43.7, lng: -79.4 })
  assert.equal(bidi.status, 400)
  const newline = await a.call('POST', '/api/bins', cookie, { name: 'Line\nbreak', lat: 43.7, lng: -79.4 })
  assert.equal(newline.status, 400)
  const spaced = await a.call('POST', '/api/bins', cookie, { name: 'Spaced', deviceId: 'SN 1', lat: 43.7, lng: -79.4 })
  assert.equal(spaced.status, 400)
  assert.match(spaced.body.error, /deviceId/)
  assert.equal(await a.uplink({ deviceId: 'SN-1\nfake log line', fillPercentage: 5 }), 400)
  assert.equal(await a.uplink({ deviceId: { nested: true }, fillPercentage: 5 }), 400)
})

// The attacks a public form or webhook gets first. Every query binds its
// values as parameters (server/store.js), so SQL typed into a field is just
// text, and markup is stored as typed and only ever shown as text.
test('SQL and HTML typed into fields is stored as text, never run', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const name = "Robert'); DROP TABLE bins;--"
  const address = '<img src=x onerror=alert(1)><script>alert(1)</script>'
  const deviceId = "SN-7'OR'1'='1"
  const made = await a.call('POST', '/api/bins', cookie, { name, address, deviceId, lat: 43.7, lng: -79.4 })
  assert.equal(made.status, 201)
  assert.equal(made.body.name, name)
  assert.equal(made.body.address, address)
  assert.equal(await a.uplink({ deviceId, fillPercentage: 40, fCnt: 1 }), 200)
  // Only the exact ID matches: an injected OR clause doesn't widen the lookup.
  assert.equal(await a.uplink({ deviceId: "x'OR'1'='1", fillPercentage: 90 }), 404)
  const bins = (await a.call('GET', '/api/bins', cookie)).body
  assert.ok(bins.some((b) => b.name === name && b.fillPercentage === 40), 'the table and the row are still there')
  for (const id of ["bin-1' OR '1'='1", '1; DROP TABLE readings', '../../server/index.js']) {
    assert.equal((await a.call('GET', `/api/bins/${encodeURIComponent(id)}/history`, cookie)).status, 404)
  }
  assert.equal((await a.call('GET', `/api/bins/${made.body.id}/history?days=1;DROP%20TABLE%20readings`, cookie)).status, 200)
  assert.equal((await a.call('DELETE', `/api/bins/${made.body.id}`, cookie)).status, 204)
})

test('one session can only hold so many live connections', async () => {
  const { cookie } = await a.login(SUPERVISOR)
  const sockets = []
  for (let i = 0; i < 20; i++) sockets.push(await openSocket(server.port, cookie))
  assert.ok(sockets.every((s) => s.opened))
  assert.equal((await openSocket(server.port, cookie)).rejected, 429)
  for (const s of sockets) s.ws.close()
  await sleep(200)
  const again = await openSocket(server.port, cookie)
  assert.ok(again.opened, 'closing them frees the room')
  again.ws.close()
})

test('any page address loads the app, so links and reloads work', async () => {
  for (const page of ['/map', '/alerts', '/bins/bin-1', '/worklist', '/no-such-page']) {
    const res = await fetch(`${server.base}${page}`)
    // 200 with the app's page, or 503 "build it first" when dist/ hasn't been built.
    assert.ok([200, 503].includes(res.status), `${page}: HTTP ${res.status}`)
    if (res.status === 200) assert.match(res.headers.get('content-type'), /html/)
  }
})

test('misconfiguration stops the server from starting', async () => {
  const weak = startServer({ NODE_ENV: 'production', BINSIGHT_DASHBOARD_SECRET: 'short-pass' })
  assert.equal(await weak.exited, 1, 'production must refuse a short password')
  const same = startServer({ BINSIGHT_CREW_SECRET: SUPERVISOR })
  assert.equal(await same.exited, 1, 'crew and supervisor passwords must differ')
  const retention = startServer({ BINSIGHT_RETENTION_DAYS: '7' })
  assert.equal(await retention.exited, 1, 'retention shorter than the 30-day chart is refused')
})
