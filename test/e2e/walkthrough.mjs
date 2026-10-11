// Real-browser walkthrough: drives the built dashboard in your installed Edge or
// Chrome (headless) against a throwaway server, the way a supervisor and a crew
// member would use it. Uses its own random passwords and a temporary database,
// never your .env values or data.
//
// Run with `npm run test:e2e` (builds the app first). To use a different
// Chromium-based browser, set BINSIGHT_E2E_BROWSER to its executable path.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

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
const workDir = mkdtempSync(path.join(tmpdir(), 'binsight-e2e-'))
const shots = path.join(workDir, 'screenshots')
mkdirSync(shots)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -> ${detail}` : ''}`)
}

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
    await fetch(`${BASE}/api/session`)
    up = true
  } catch {
    await sleep(100)
  }
}
if (!up) {
  console.error(`Server did not start:\n${serverLog}`)
  process.exit(1)
}

async function launchBrowser() {
  const options = { headless: true }
  if (process.env.BINSIGHT_E2E_BROWSER) return chromium.launch({ ...options, executablePath: process.env.BINSIGHT_E2E_BROWSER })
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ ...options, channel })
    } catch {
      // not installed; try the next one
    }
  }
  throw new Error('No Edge or Chrome found. Install one, or set BINSIGHT_E2E_BROWSER to a Chromium-based browser.')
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

try {
  browser = await launchBrowser()

  // ================= supervisor, desktop =================
  const sctx = await browser.newContext({ viewport: { width: 1360, height: 860 } })
  const sp = await sctx.newPage()
  watch(sp, 'supervisor')
  await sp.goto(BASE)
  await sp.getByLabel('Password').waitFor()
  await sp.screenshot({ path: `${shots}/1-login.png` })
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

  // Alerts: same 4 bins; "Mark collected" has an undo window
  await sp.getByRole('button', { name: 'Alerts' }).click()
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
  await sp.getByRole('button', { name: 'Map' }).click()
  const tile = await sp.waitForResponse((r) => r.url().includes('tiles.openfreemap.org'), { timeout: 15000 }).catch(() => null)
  await sleep(3500)
  check('map loads its tiles under the CSP', Boolean(tile) && tile.status() < 400, tile ? `tile HTTP ${tile.status()}` : 'no tile request (offline?)')
  check('map shows every bin', (await sp.locator('.bin-pin').count()) === 7, `${await sp.locator('.bin-pin').count()} pins`)
  await sp.screenshot({ path: `${shots}/3-map.png` })

  // bin detail: dialog behaviour
  await sp.getByRole('button', { name: 'Dashboard' }).click()
  await sp.locator('.bin-card', { hasText: 'Market Square North' }).click()
  await sp.locator('.detail-panel').waitFor()
  await sleep(800)
  await sp.screenshot({ path: `${shots}/4-detail.png` })
  check('detail panel is announced as a dialog', (await sp.getByRole('dialog', { name: 'Market Square North' }).count()) === 1)
  await sp.keyboard.press('Escape')
  await sleep(200)
  check('Escape closes the detail panel', (await sp.locator('.detail-panel').count()) === 0)
  check('focus returns to the card that opened it', await sp.evaluate(() => document.activeElement?.textContent?.includes('Market Square North')))

  // Remove asks on the page, not in a browser pop-up
  sp.on('dialog', (d) => {
    problems.push(`[supervisor] unexpected browser ${d.type()} pop-up: ${d.message()}`)
    d.dismiss()
  })
  await sp.locator('.bin-card', { hasText: 'Kensington Corner' }).click()
  const panel = sp.locator('.detail-panel')
  await panel.getByRole('button', { name: 'Remove' }).click()
  check('Remove asks first, on the page', await panel.getByText(/Remove Kensington Corner\?/).isVisible())
  check('the question starts on Cancel (the safe choice)', await sp.evaluate(() => document.activeElement?.textContent?.trim() === 'Cancel'))
  await sp.screenshot({ path: `${shots}/4b-remove-confirm.png` })
  await sp.keyboard.press('Escape')
  await sleep(150)
  check('Escape backs out of the question, panel stays open', (await panel.count()) === 1 && (await panel.getByRole('button', { name: 'Remove bin' }).count()) === 0)
  check('focus goes back to Remove', await sp.evaluate(() => document.activeElement?.textContent?.trim() === 'Remove'))
  await panel.getByRole('button', { name: 'Remove' }).click()
  await panel.getByRole('button', { name: 'Remove bin' }).click()
  await panel.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  const gone = await fetch(`${BASE}/api/bins/bin-5/history`, { headers: { Cookie: seedCookie } })
  check('confirming removes the bin and closes the panel', (await panel.count()) === 0 && gone.status === 404, `history HTTP ${gone.status}`)
  check('removed bin is gone from the dashboard', (await sp.locator('.bin-card', { hasText: 'Kensington Corner' }).count()) === 0)

  // worklist from the dashboard (supervisor: has a way back)
  await sp.getByRole('button', { name: /Crew worklist/ }).click()
  await sp.getByRole('heading', { name: 'Bin worklist' }).waitFor()
  check(
    'supervisor worklist has "Dashboard" and "Log out"',
    (await sp.getByRole('button', { name: /Dashboard/ }).isVisible()) && (await sp.getByRole('button', { name: 'Log out' }).isVisible()),
  )
  await sp.getByRole('button', { name: /Dashboard/ }).click()
  await sp.getByRole('button', { name: /Add bin/ }).waitFor()

  // logout -> login screen, and the old cookie is dead server-side
  const cookieBefore = (await sctx.cookies()).find((c) => c.name === 'binsight_session')
  await sp.getByRole('button', { name: 'Log out' }).click()
  await sp.getByLabel('Password').waitFor()
  const reuse = await fetch(`${BASE}/api/session`, { headers: { Cookie: `binsight_session=${cookieBefore.value}` } })
  check('after Log out, a copy of the old cookie is rejected', reuse.status === 401, String(reuse.status))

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
  check('crew has no way to the dashboard', (await cp.getByRole('button', { name: /Dashboard/ }).count()) === 0)
  check('crew sees the 4 bins at 50%+', (await cp.locator('.work-row').count()) === 4, `${await cp.locator('.work-row').count()} rows`)
  check('the demo bin is labelled "Demo"', (await cp.locator('.work-row', { hasText: 'Demo bin 2' }).locator('.demo-label').count()) === 1)
  await cp.screenshot({ path: `${shots}/5-crew-worklist.png` })

  await cp.goto(`${BASE}/`) // typing the dashboard address doesn't help
  await cp.getByRole('heading', { name: 'Bin worklist' }).waitFor()
  check('crew opening "/" still gets only the worklist', (await cp.getByRole('button', { name: /Add bin/ }).count()) === 0)

  await cp.locator('.work-row', { hasText: 'Market Square North' }).getByRole('button', { name: 'Mark emptied' }).click()
  await cp.locator('.work-toast').waitFor()
  await sleep(300)
  await cp.screenshot({ path: `${shots}/6-crew-undo-toast.png` })
  await sleep(5500)
  check('after the undo window the bin leaves the list', (await cp.locator('.work-row').count()) === 3)
  const crewCookie = (await cctx.cookies()).find((c) => c.name === 'binsight_session').value
  const market = await history('bin-1', `binsight_session=${crewCookie}`)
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

  // Expected noise: 401s before login / after logout, the deliberate 403, and
  // connection failures after the server was stopped on purpose.
  const unexpected = problems.filter(
    (p) => !/status of 40[13]|HTTP Authentication failed|ERR_CONNECTION_REFUSED|WebSocket connection to .* failed/.test(p),
  )
  check('no unexpected console errors, page errors, pop-ups or CSP violations', unexpected.length === 0, unexpected.join(' | '))
} catch (err) {
  failures++
  console.log(`FAIL  walkthrough stopped: ${err.message.split('\n')[0]}`)
} finally {
  await browser?.close()
  server.kill()
  await serverExited
}

console.log(`\nScreenshots: ${shots}`)
console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
