// Real-browser walkthrough: drives the built dashboard in your installed Edge or
// Chrome (headless) against a throwaway server, the way a supervisor and a crew
// member would use it: pages and their addresses, Back and reload, signing in
// with a password and with Google, the forms, and a network that blocks the
// live connection. Uses its own random passwords, a stand-in for Google and a
// temporary database, never your .env values or data.
//
// Run with `npm run test:e2e` (builds the app first). To use a different
// Chromium-based browser, set BINSIGHT_E2E_BROWSER to its executable path.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './helpers.mjs'
import { startMockGoogle, TEST_CLIENT_ID, TEST_CLIENT_SECRET } from '../mock-google.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
if (!existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('No build in dist/. Run `npm run test:e2e`, which builds first.')
  process.exit(1)
}

const secret = () => randomBytes(24).toString('hex')
const SUPERVISOR = secret()
const CREW = secret()
const UPLINK = secret()
const PORT = 20000 + Math.floor(Math.random() * 20000)
const BASE = `http://localhost:${PORT}`
const workDir = mkdtempSync(path.join(tmpdir(), 'binlet-e2e-'))
const shots = path.join(workDir, 'screenshots')
mkdirSync(shots)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -> ${detail}` : ''}`)
}

// A stand-in for Google's sign-in servers (see test/mock-google.mjs), on
// 127.0.0.1 while the app is on localhost: a different site, like Google's
// real one, so the cookies behave as they will for real.
const google = await startMockGoogle()

const server = spawn(process.execPath, ['--no-warnings', 'server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(PORT),
    BINSIGHT_DB: path.join(workDir, 'e2e.db'),
    BINSIGHT_DASHBOARD_SECRET: SUPERVISOR,
    BINSIGHT_CREW_SECRET: CREW,
    BINSIGHT_UPLINK_SECRET: UPLINK,
    // Pinned so a value in your .env can't change what this test expects.
    NODE_ENV: 'test',
    BINSIGHT_ENABLE_SIMULATION: 'true',
    BINSIGHT_TRUST_PROXY: '0',
    BINSIGHT_RETENTION_DAYS: '0',
    BINSIGHT_SESSION_TTL_MS: '',
    BINSIGHT_ALLOWED_ORIGINS: '',
    BINSIGHT_PUBLIC_URL: '',
    BINSIGHT_GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    BINSIGHT_GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
    BINSIGHT_GOOGLE_TEST_ISSUER: google.issuer,
    BINSIGHT_GOOGLE_SUPERVISORS: 'boss@example.org',
    BINSIGHT_GOOGLE_CREW: '@crew.example.org',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))
const serverExited = new Promise((resolve) => server.once('exit', resolve))
let up = false
for (let i = 0; i < 100 && !up; i++) {
  try {
    await fetch(`${BASE}/api/auth/methods`)
    up = true
  } catch {
    await sleep(100)
  }
}
if (!up) {
  console.error(`Server did not start:\n${serverLog}`)
  process.exit(1)
}

// --- seed a small realistic fleet through the real API
const json = { 'Content-Type': 'application/json' }
const seedLogin = await fetch(`${BASE}/api/login`, { method: 'POST', headers: json, body: JSON.stringify({ password: SUPERVISOR }) })
const seedCookie = seedLogin.headers.getSetCookie()[0].split(';')[0]
const authed = { ...json, Cookie: seedCookie, Origin: BASE }
const history = async (id, cookie = seedCookie) =>
  (await (await fetch(`${BASE}/api/bins/${id}/history?days=1`, { headers: { Cookie: cookie } })).json()).points
const fleet = [
  ['Market Square North', '200 Main St', 43.6532, -79.3832, 'SN-1001', 92],
  ['Union Station East', '65 Front St W', 43.6453, -79.3806, 'SN-1002', 71],
  ['City Hall Plaza', '100 Queen St W', 43.6534, -79.3841, 'SN-1003', 55],
  ['Harbourfront Walk', '235 Queens Quay W', 43.6387, -79.3832, 'SN-1004', 18],
  ['Kensington Corner', '160 Baldwin St', 43.6547, -79.4006, 'SN-1005', 34],
]
for (const [name, address, lat, lng, deviceId, fill] of fleet) {
  await fetch(`${BASE}/api/bins`, { method: 'POST', headers: authed, body: JSON.stringify({ name, address, lat, lng, deviceId }) })
  await fetch(`${BASE}/api/uplink`, {
    method: 'POST',
    headers: { ...json, 'X-Uplink-Secret': UPLINK },
    body: JSON.stringify({ deviceId, fillPercentage: fill, batteryPercentage: deviceId === 'SN-1004' ? 12 : 88, fCnt: 1 }),
  })
}
// Two demo bins: "Demo bin 1" at 39% (not on the crew list), "Demo bin 2" at 70% (on it).
await fetch(`${BASE}/api/simulations`, { method: 'POST', headers: authed, body: JSON.stringify({ count: 2 }) })

let browser
const problems = []
function watch(page, who) {
  page.on('console', (m) => {
    if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) {
      problems.push(`[${who}] console ${m.type()}: ${m.text().slice(0, 200)}`)
    }
  })
  page.on('pageerror', (e) => problems.push(`[${who}] page error: ${e.message.slice(0, 200)}`))
}
const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 0)

try {
  browser = await launchBrowser()

  // ================= supervisor, desktop =================
  const sctx = await browser.newContext({ viewport: { width: 1360, height: 860 } })
  const sp = await sctx.newPage()
  watch(sp, 'supervisor')
  await sp.goto(BASE)
  await sp.getByLabel('Password').waitFor()
  check(
    'login offers Google and a password',
    (await sp.getByRole('link', { name: 'Continue with Google' }).isVisible()) && (await sp.getByLabel('Password').isVisible()),
  )
  await sp.screenshot({ path: `${shots}/1-login.png` })
  await sp.getByRole('button', { name: 'Log in' }).click()
  check('an empty password is caught on the page, not by a browser bubble', /Enter the password/.test(await sp.locator('#password-error').textContent()))
  await sp.getByLabel('Password').fill('not-the-password')
  await sp.getByRole('button', { name: 'Log in' }).click()
  await sp.getByRole('alert').waitFor()
  check('wrong password says so', (await sp.getByRole('alert').textContent()).includes('Wrong password'))
  await sp.getByLabel('Password').fill(SUPERVISOR)
  await sp.getByRole('button', { name: 'Log in' }).click()
  await sp.getByText('Market Square North').first().waitFor({ timeout: 8000 })
  check('supervisor lands on the dashboard', await sp.getByRole('button', { name: /Add bin/ }).isVisible())
  await sleep(600)
  await sp.screenshot({ path: `${shots}/2-dashboard.png` })
  const needPickup = (await sp.locator('.kpi', { hasText: 'Need pickup' }).locator('.kpi-value').textContent()).trim()
  check('"Need pickup" matches the crew list (92, 71, 70 demo, 55)', needPickup === '4', `shows ${needPickup}`)

  // Alerts: its own page. Same 4 bins; "Mark collected" has an undo window
  await sp.getByRole('link', { name: 'Alerts' }).click()
  await sp.waitForURL(`${BASE}/alerts`)
  check('Alerts is its own page, at /alerts', sp.url() === `${BASE}/alerts`)
  check('the browser tab names the page', (await sp.title()).startsWith('Alerts'), await sp.title())
  check('the sidebar marks where you are', (await sp.locator('.nav-item[aria-current="page"]').textContent()).includes('Alerts'))
  const alertRows = () => sp.locator('.alert-section--full .alert-row').count()
  check('Alerts "Needs collection" lists the same 4 bins', (await alertRows()) === 4, `${await alertRows()} rows`)
  await sp.locator('.alert-row', { hasText: 'Union Station East' }).getByRole('button', { name: /Mark collected/ }).click()
  await sp.locator('.action-toast').waitFor()
  check('Mark collected shows Undo and hides the row', (await alertRows()) === 3)
  await sp.locator('.action-toast').getByRole('button', { name: 'Undo' }).click()
  await sleep(5600) // past the window: an un-undone click would have been sent by now
  const union = await history('bin-2')
  check('Undo: the row is back and nothing was recorded', (await alertRows()) === 4 && union.every((p) => p.source !== 'collection'))

  // map, with the CSP in force
  await sp.getByRole('link', { name: 'Map' }).click()
  await sp.waitForURL(`${BASE}/map`)
  const tile = await sp.waitForResponse((r) => r.url().includes('tiles.openfreemap.org'), { timeout: 15000 }).catch(() => null)
  await sleep(3500)
  check('map loads its tiles under the CSP', Boolean(tile) && tile.status() < 400, tile ? `tile HTTP ${tile.status()}` : 'no tile request (offline?)')
  check('map shows every bin', (await sp.locator('.bin-pin').count()) === 7, `${await sp.locator('.bin-pin').count()} pins`)
  await sp.screenshot({ path: `${shots}/3-map.png` })
  await sp.locator('.bin-pin', { hasText: '92%' }).click()
  await sp.waitForURL(`${BASE}/bins/bin-1`, { timeout: 5000 }).catch(() => {})
  check("a pin opens that bin's own page", sp.url() === `${BASE}/bins/bin-1`, sp.url())
  await sp.goBack()
  await sp.waitForURL(`${BASE}/map`)
  await sp.locator('.bin-pin').first().waitFor()
  check('Back returns to the map', (await sp.locator('.bin-pin').count()) === 7)

  // a map opened straight from its address fits the bins (it used to stay blank)
  await sp.reload()
  await sp.locator('.bin-pin').first().waitFor({ timeout: 10000 })
  await sleep(500)
  const pinsInView = await sp.evaluate(() => {
    const box = document.querySelector('.map-container').getBoundingClientRect()
    return [...document.querySelectorAll('.bin-pin')].filter((pin) => {
      const r = pin.getBoundingClientRect()
      return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom
    }).length
  })
  check('a reloaded map opens on the whole fleet', pinsInView === 7, `${pinsInView} of 7 pins in view`)

  // dashboard filter in the address, kept across a visit to a bin's page
  await sp.getByRole('link', { name: 'Dashboard' }).click()
  await sp.waitForURL(`${BASE}/`)
  await sp.getByRole('button', { name: /^Full/ }).click()
  await sp.waitForURL(`${BASE}/?status=full`)
  await sp.locator('.bin-card', { hasText: 'Market Square North' }).click()
  await sp.waitForURL(`${BASE}/bins/bin-1`)
  await sp.getByRole('heading', { name: 'Market Square North', level: 1 }).waitFor()
  await sp.locator('.recharts-surface').waitFor({ timeout: 5000 }).catch(() => {})
  await sleep(500)
  await sp.screenshot({ path: `${shots}/4-bin-page.png` })
  check('a bin card opens its own page, at /bins/<id>', sp.url() === `${BASE}/bins/bin-1`)
  check("it's a page, not a panel over the list", (await sp.locator('[role=dialog]').count()) === 0 && (await sp.locator('.bin-card').count()) === 0)
  check('the tab is named after the bin', (await sp.title()).startsWith('Market Square North'))
  check('focus moves to the new page’s heading', await sp.evaluate(() => document.activeElement?.id === 'page-title'))
  check('the history chart draws', await sp.locator('.recharts-surface').isVisible())
  await sp.getByRole('button', { name: '30d' }).click()
  await sp.waitForURL(`${BASE}/bins/bin-1?days=30`)
  await sp.reload()
  await sp.getByRole('heading', { name: 'Market Square North', level: 1 }).waitFor()
  check('a reload stays on the bin page and its 30-day view', (await sp.getByRole('button', { name: '30d' }).getAttribute('aria-pressed')) === 'true')
  check('its back link names the page it came from', (await sp.locator('.page-back').textContent()).includes('Dashboard'))
  await sp.locator('.page-back').click()
  await sp.waitForURL(`${BASE}/?status=full`)
  check('…and returns to the list with its filter still on', (await sp.locator('.chip--active').textContent()).startsWith('Full'))
  await sp.goForward()
  await sp.waitForURL(/\/bins\/bin-1/)
  await sp.getByRole('link', { name: 'Show on map' }).click()
  await sp.waitForURL(`${BASE}/map?bin=bin-1`)
  await sp.locator('.bin-pin--selected').waitFor({ timeout: 8000 }).catch(() => {})
  check('"Show on map" opens the map on that bin, highlighted', (await sp.locator('.bin-pin--selected').count()) === 1)

  // Remove asks on the page, not in a browser pop-up
  sp.on('dialog', (d) => {
    problems.push(`[supervisor] unexpected browser ${d.type()} pop-up: ${d.message()}`)
    d.dismiss()
  })
  await sp.getByRole('link', { name: 'Dashboard' }).click()
  await sp.locator('.bin-card', { hasText: 'Kensington Corner' }).click()
  await sp.waitForURL(`${BASE}/bins/bin-5`)
  const page = sp.locator('.bin-page')
  await page.getByRole('button', { name: 'Remove' }).click()
  check('Remove asks first, on the page', await page.getByText(/Remove Kensington Corner\?/).isVisible())
  check('the question starts on Cancel (the safe choice)', await sp.evaluate(() => document.activeElement?.textContent?.trim() === 'Cancel'))
  await sp.screenshot({ path: `${shots}/4b-remove-confirm.png` })
  await sp.keyboard.press('Escape')
  await sleep(150)
  check('Escape backs out of the question', (await page.getByRole('button', { name: 'Remove bin' }).count()) === 0)
  check('focus goes back to Remove', await sp.evaluate(() => document.activeElement?.textContent?.trim() === 'Remove'))
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('button', { name: 'Remove bin' }).click()
  await sp.waitForURL(`${BASE}/`, { timeout: 5000 }).catch(() => {})
  const gone = await fetch(`${BASE}/api/bins/bin-5/history`, { headers: { Cookie: seedCookie } })
  check('confirming removes the bin and goes back to the list', sp.url() === `${BASE}/` && gone.status === 404, `${sp.url()}, history HTTP ${gone.status}`)
  check('removed bin is gone from the dashboard', (await sp.locator('.bin-card', { hasText: 'Kensington Corner' }).count()) === 0)

  // registering a bin: the form says what's wrong, field by field
  await sp.getByRole('button', { name: /Add bin/ }).click()
  const form = sp.getByRole('dialog', { name: 'Register a bin' })
  await form.getByRole('button', { name: 'Register bin' }).click()
  check(
    'an empty form names each missing field',
    (await form.locator('#add-bin-name-error').isVisible()) && (await form.locator('#add-bin-lat-error').isVisible()) && (await form.locator('#add-bin-lng-error').isVisible()),
  )
  check('focus goes to the first field to fix', await sp.evaluate(() => document.activeElement?.getAttribute('aria-describedby') === 'add-bin-name-error'))
  await form.getByLabel('Name').fill('Test Plaza')
  await form.getByLabel('Sensor ID').fill('SN 9001')
  await form.getByLabel('Latitude').evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text', '43.6510, -79.3470')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  check(
    'pasting "lat, lng" from a map app fills both fields',
    (await form.getByLabel('Latitude').inputValue()) === '43.6510' && (await form.getByLabel('Longitude').inputValue()) === '-79.3470',
  )
  await form.getByRole('button', { name: 'Register bin' }).click()
  check('a sensor ID with a space is caught', /can't contain spaces/.test((await form.locator('#add-bin-deviceId-error').textContent().catch(() => '')) ?? ''))
  await sp.screenshot({ path: `${shots}/4c-add-bin-errors.png` })
  await form.getByLabel('Sensor ID').fill('SN-1002')
  await form.getByRole('button', { name: 'Register bin' }).click()
  await form.locator('#add-bin-deviceId-error').waitFor({ timeout: 5000 }).catch(() => {})
  check("the server's refusal shows under the field it's about", /already registered/.test((await form.locator('#add-bin-deviceId-error').textContent().catch(() => '')) ?? ''))
  await form.getByLabel('Sensor ID').fill('SN-9001')
  await form.getByRole('button', { name: 'Register bin' }).click()
  await sp.waitForURL(/\/bins\/bin-\d+$/, { timeout: 5000 }).catch(() => {})
  check('a new bin opens on its own page', (await sp.getByRole('heading', { name: 'Test Plaza', level: 1 }).count()) === 1, sp.url())

  // worklist from the dashboard (supervisor: has a way back)
  await sp.getByRole('link', { name: /Crew worklist/ }).click()
  await sp.waitForURL(`${BASE}/worklist`)
  await sp.getByRole('heading', { name: 'Bin worklist' }).waitFor()
  check(
    'supervisor worklist has a way back and "Log out"',
    (await sp.locator('a.worklist-back').isVisible()) && (await sp.getByRole('button', { name: 'Log out' }).isVisible()),
  )
  await sp.locator('a.worklist-back').click()
  await sp.getByRole('button', { name: /Add bin/ }).waitFor()

  // an address that isn't a page
  await sp.goto(`${BASE}/no-such-page`)
  await sp.getByRole('heading', { name: 'Page not found' }).waitFor({ timeout: 8000 }).catch(() => {})
  check('an unknown address says so, with a way back', (await sp.getByRole('link', { name: 'Go to the dashboard' }).count()) === 1)
  await sp.goto(`${BASE}/bins/bin-999`)
  await sp.getByText("This bin isn't registered.").waitFor({ timeout: 8000 }).catch(() => {})
  check("a bin that doesn't exist says so", (await sp.getByText("This bin isn't registered.").count()) === 1)

  // logout -> login screen, and the old cookie is dead server-side
  await sp.goto(BASE)
  await sp.getByRole('button', { name: /Add bin/ }).waitFor()
  const cookieBefore = (await sctx.cookies()).find((c) => c.name === 'binlet_session')
  await sp.getByRole('button', { name: 'Log out' }).click()
  await sp.getByLabel('Password').waitFor()
  const reuse = await fetch(`${BASE}/api/session`, { headers: { Cookie: `binlet_session=${cookieBefore.value}` } })
  check('after Log out, a copy of the old cookie is rejected', reuse.status === 401, String(reuse.status))

  // ================= Google sign-in =================
  const gctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const gp = await gctx.newPage()
  watch(gp, 'google')
  await gp.goto(`${BASE}/alerts`) // a link to a page, opened before signing in
  google.setAccount({ email: 'stranger@example.com', name: 'Stranger' })
  await gp.getByRole('link', { name: 'Continue with Google' }).click()
  await gp.getByRole('alert').waitFor({ timeout: 8000 })
  check(
    'an account nobody listed is turned away, with the reason',
    /doesn't have access/.test(await gp.getByRole('alert').textContent()) && gp.url() === `${BASE}/alerts`,
    gp.url(),
  )
  google.setAccount({ email: 'boss@example.org', name: 'Pat Boss' })
  await gp.getByRole('link', { name: 'Continue with Google' }).click()
  await gp.locator('.signed-in').waitFor({ timeout: 8000 }).catch(() => {})
  check('Google sign-in lands on the page that was asked for', gp.url() === `${BASE}/alerts` && (await gp.getByRole('heading', { name: 'Alerts', level: 1 }).count()) === 1, gp.url())
  check('the sidebar says who is signed in', /Pat Boss/.test((await gp.locator('.signed-in').textContent().catch(() => '')) ?? ''))
  await gp.locator('.sim-note', { hasText: 'Live' }).waitFor({ timeout: 8000 }).catch(() => {})
  check('the live feed connects after coming back from Google', (await gp.locator('.sim-note', { hasText: 'Live' }).count()) === 1)
  await gp.screenshot({ path: `${shots}/8-google-signed-in.png` })
  await gctx.close()

  // ================= a network that blocks WebSockets =================
  const bctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  // What a blocking proxy looks like from the page: every connection fails
  // before it opens, while normal requests go through.
  await bctx.addInitScript(() => {
    class BlockedSocket {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSING = 2
      static CLOSED = 3
      readyState = 0
      constructor() {
        setTimeout(() => {
          this.readyState = 3
          this.onerror?.(new Event('error'))
          this.onclose?.(new CloseEvent('close', { code: 1006 }))
        }, 30)
      }
      close() {}
      send() {}
    }
    window.WebSocket = BlockedSocket
  })
  const bp = await bctx.newPage()
  watch(bp, 'blocked-ws')
  await bp.goto(BASE)
  await bp.getByLabel('Password').fill(SUPERVISOR)
  await bp.getByRole('button', { name: 'Log in' }).click()
  await bp.locator('.sim-note', { hasText: 'checking every' }).waitFor({ timeout: 10000 }).catch(() => {})
  check(
    'where WebSockets are blocked, the page falls back to checking every 15 s',
    (await bp.locator('.sim-note', { hasText: 'checking every' }).count()) === 1 && (await bp.locator('.bin-card').count()) > 0 && (await bp.locator('.feed-banner').count()) === 0,
  )
  await bctx.close()

  // ================= crew, phone =================
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const cp = await cctx.newPage()
  watch(cp, 'crew')
  await cp.goto(BASE)
  await cp.getByLabel('Password').fill(CREW)
  await cp.getByRole('button', { name: 'Log in' }).click()
  await cp.getByRole('heading', { name: 'Bin worklist' }).waitFor({ timeout: 8000 })
  await sleep(500)
  check('crew lands straight on the worklist', true)
  check('crew has no way to the dashboard', (await cp.locator('a.worklist-back').count()) === 0)
  check('crew sees the 4 bins at 50%+', (await cp.locator('.work-row').count()) === 4, `${await cp.locator('.work-row').count()} rows`)
  check('the demo bin is labelled "Demo"', (await cp.locator('.work-row', { hasText: 'Demo bin 2' }).locator('.demo-label').count()) === 1)
  check('nothing scrolls sideways on a phone', await noSidewaysScroll(cp))
  await cp.screenshot({ path: `${shots}/5-crew-worklist.png` })

  await cp.goto(`${BASE}/bins/bin-1`) // typing a dashboard address doesn't help
  await cp.getByRole('heading', { name: 'Bin worklist' }).waitFor()
  check('crew opening a dashboard page still gets only the worklist', (await cp.getByRole('button', { name: /Add bin/ }).count()) === 0)

  await cp.locator('.work-row', { hasText: 'Market Square North' }).getByRole('button', { name: 'Mark emptied' }).click()
  await cp.locator('.work-toast').waitFor()
  await sleep(300)
  await cp.screenshot({ path: `${shots}/6-crew-undo-toast.png` })
  await sleep(5500)
  check('after the undo window the bin leaves the list', (await cp.locator('.work-row').count()) === 3)
  const crewCookie = (await cctx.cookies()).find((c) => c.name === 'binlet_session').value
  const market = await history('bin-1', `binlet_session=${crewCookie}`)
  check('the server recorded exactly one pickup', market.filter((p) => p.source === 'collection').length === 1)

  const forbidden = await cp.evaluate(async () => (await fetch('/api/bins/bin-2', { method: 'DELETE' })).status)
  check('crew cannot delete a bin even by calling the API directly', forbidden === 403, String(forbidden))

  await cp.getByRole('button', { name: 'Log out' }).click()
  await cp.getByLabel('Password').waitFor()
  check('crew Log out returns to the login screen', true)

  // the server goes away mid-shift: the list must say it's frozen
  await cp.getByLabel('Password').fill(CREW)
  await cp.getByRole('button', { name: 'Log in' }).click()
  await cp.getByRole('heading', { name: 'Bin worklist' }).waitFor()
  await sleep(500)
  server.kill()
  await cp.locator('.feed-banner').waitFor({ timeout: 8000 }).catch(() => {})
  const banner = (await cp.locator('.feed-banner').textContent().catch(() => '')) ?? ''
  check('when the server drops, the crew list says live updates stopped', /Live updates stopped at/.test(banner), banner.trim().slice(0, 80))
  check('and still shows the last known bins', (await cp.locator('.work-row').count()) === 3)
  await cp.screenshot({ path: `${shots}/7-crew-feed-lost.png` })

  // Expected noise: 401s before login / after logout, the deliberate 403, the
  // deliberately duplicated sensor ID (409), and connection failures after
  // the server was stopped on purpose.
  const unexpected = problems.filter(
    (p) => !/status of 40[139]|HTTP Authentication failed|ERR_CONNECTION_REFUSED|WebSocket connection to .* failed/.test(p),
  )
  check('no unexpected console errors, page errors, pop-ups or CSP violations', unexpected.length === 0, unexpected.join(' | '))
} catch (err) {
  failures++
  console.log(`FAIL  walkthrough stopped: ${err.message.split('\n')[0]}`)
} finally {
  await browser?.close()
  server.kill()
  await serverExited
  await google.close()
}

console.log(`\nScreenshots: ${shots}`)
console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
