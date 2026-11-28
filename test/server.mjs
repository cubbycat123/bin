// Starts real server processes for the tests, with throwaway secrets and a
// throwaway database — never your .env values or data. Shared by
// test/http.test.js and test/google.test.js.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const secret = () => randomBytes(24).toString('hex')
export const SUPERVISOR = secret()
export const CREW = secret()
export const UPLINK = secret()
export const DEV_ORIGIN = 'http://localhost:5173'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dataDir = mkdtempSync(path.join(tmpdir(), 'binlet-test-'))

// Settings a .env file could otherwise slip into a test server (the server
// loads .env, but never over a variable that is already set, even to '').
const PINNED = {
  BINSIGHT_GOOGLE_CLIENT_ID: '',
  BINSIGHT_GOOGLE_CLIENT_SECRET: '',
  BINSIGHT_GOOGLE_SUPERVISORS: '',
  BINSIGHT_GOOGLE_CREW: '',
  BINSIGHT_GOOGLE_TEST_ISSUER: '',
  BINSIGHT_PUBLIC_URL: '',
  BINSIGHT_ALLOWED_ORIGINS: '',
  BINSIGHT_TRUST_PROXY: '',
  BINSIGHT_ENABLE_SIMULATION: '',
  BINSIGHT_RETENTION_DAYS: '',
  BINSIGHT_SESSION_TTL_MS: '',
}

export function startServer(extraEnv = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      ...PINNED,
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
        await fetch(`http://localhost:${port}/api/auth/methods`)
        return true
      } catch {
        await sleep(100)
      }
    }
    return false
  })()
  return { port, child, ready, exited, output: () => output, base: `http://localhost:${port}` }
}

/** `origin`: the page the requests claim to come from. The dev server's by
 * default; a production server only trusts its own address. */
export function api(base, origin = DEV_ORIGIN) {
  const headers = (cookie, extra) => ({ 'Content-Type': 'application/json', Origin: origin, ...(cookie && { Cookie: cookie }), ...extra })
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

export function cleanUp() {
  // Windows keeps a file locked for a moment after the process holding it exits.
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
