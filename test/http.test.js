// End-to-end checks against a real server process: logins and roles, logout,
// session expiry, WebSocket origin checks, rate limits, security headers.
// Uses throwaway secrets and a throwaway database — never your .env values or
// data. Run with `npm test`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const secret = () => randomBytes(24).toString('hex')
const SUPERVISOR = secret()
const CREW = secret()
const UPLINK = secret()
const DEV_ORIGIN = 'http://localhost:5173'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dataDir = mkdtempSync(path.join(tmpdir(), 'binsight-test-'))

function startServer(extraEnv = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      BINSIGHT_DB: path.join(dataDir, `${port}.db`),
      BINSIGHT_DASHBOARD_SECRET: SUPERVISOR,
      BINSIGHT_CREW_SECRET: CREW,
      BINSIGHT_UPLINK_SECRET: UPLINK,
      NODE_ENV: 'test',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (d) => (output += d))
  child.stderr.on('data', (d) => (output += d))
  const exited = new Promise((resolve) => child.once('exit', resolve))
  const ready = (async () => {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode != null) return false
      try {
        await fetch(`http://localhost:${port}/api/session`)
        return true
      } catch {
        await sleep(100)
      }
    }
    return false
  })()
  return { port, child, ready, exited, output: () => output, base: `http://localhost:${port}` }
}

function api(base) {
  const headers = (cookie, extra) => ({ 'Content-Type': 'application/json', Origin: DEV_ORIGIN, ...(cookie && { Cookie: cookie }), ...extra })
  return {
    async login(password, extra = {}) {
      const res = await fetch(`${base}/api/login`, { method: 'POST', headers: headers(null, extra), body: JSON.stringify({ password }) })
      const setCookie = res.headers.getSetCookie()[0] ?? ''
      return { status: res.status, body: await res.json(), setCookie, cookie: setCookie.split(';')[0], headers: res.headers }
    },
    async call(method, url, cookie, body, extra) {
      const res = await fetch(`${base}${url}`, { method, headers: headers(cookie, extra), body: body && JSON.stringify(body) })
      return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }
    },
    uplink: (body, key = UPLINK) =>
      fetch(`${base}/api/uplink`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Uplink-Secret': key }, body: JSON.stringify(body) }).then((r) => r.status),
  }
}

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
  // Windows keeps a file locked for a moment after the process holding it exits.
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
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
    const p = api(prod.base)
    const { cookie, body } = await p.login(SUPERVISOR)
    assert.equal(body.simulation, false)
    assert.equal((await p.call('POST', '/api/simulations', cookie, { count: 1 })).status, 403)
  } finally {
    prod.child.kill()
  }
  const { cookie, body } = await a.login(SUPERVISOR) // NODE_ENV=test: allowed
  assert.equal(body.simulation, true)
  assert.equal((await a.call('POST', '/api/simulations', cookie, { count: 2 })).status, 201)
  const names = (await a.call('GET', '/api/bins', cookie)).body.filter((x) => x.simulated).map((x) => x.name)
  assert.deepEqual(names.sort(), ['Demo bin 1', 'Demo bin 2'])
})

test('misconfiguration stops the server from starting', async () => {
  const weak = startServer({ NODE_ENV: 'production', BINSIGHT_DASHBOARD_SECRET: 'short-pass' })
  assert.equal(await weak.exited, 1, 'production must refuse a short password')
  const same = startServer({ BINSIGHT_CREW_SECRET: SUPERVISOR })
  assert.equal(await same.exited, 1, 'crew and supervisor passwords must differ')
  const retention = startServer({ BINSIGHT_RETENTION_DAYS: '7' })
  assert.equal(await retention.exited, 1, 'retention shorter than the 30-day chart is refused')
})
