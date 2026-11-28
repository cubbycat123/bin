// Real-browser checks for the public website (ad-website/) and its live demo:
// builds the site into a temporary folder with test settings, serves it the way
// a static host would, and drives it in your installed Edge or Chrome.
//
// Run with `npm run test:site` (builds the demo first). Your site.config.js is
// left alone and ad-website/dist/ isn't touched.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser, parseHeadersFile, serveStatic } from './helpers.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const siteDir = path.join(root, 'ad-website')
if (!existsSync(path.join(siteDir, 'public', 'demo', 'index.html'))) {
  console.error('No demo build in ad-website/public/demo. Run `npm run test:site`, which builds it first.')
  process.exit(1)
}

const SITE_URL = 'https://binlet.test'
const SITE_EMAIL = 'pilots@binlet.test'
const workDir = mkdtempSync(path.join(tmpdir(), 'binlet-site-'))
const out = path.join(workDir, 'dist')
const shots = path.join(workDir, 'screenshots')
mkdirSync(shots)

let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -> ${detail}` : ''}`)
}

const vite = path.join(root, 'ad-website', 'node_modules', 'vite', 'bin', 'vite.js')
const build = (env) =>
  spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir'], {
    cwd: siteDir,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  })

// --- the build refuses a site that can't take pilot requests
const refused = build({ SITE_URL: 'not a domain', SITE_EMAIL: 'nobody' })
check('build refuses a bad domain and email', refused.status !== 0 && /site\.config\.js/.test(refused.stderr + refused.stdout))

// With a dashboard address, "Sign in" links to it (menu and footer).
const withApp = build({ SITE_URL, SITE_EMAIL, SITE_APP_URL: 'https://app.binlet.test' })
const appLinks = withApp.status === 0 ? readFileSync(path.join(out, 'index.html'), 'utf8').match(/<a [^>]*href="https:\/\/app\.binlet\.test"[^>]*>Sign in<\/a>/g) : null
check('"Sign in" links to the dashboard when there is one', appLinks?.length === 2, `${appLinks?.length ?? 0} links`)

const built = build({ SITE_URL, SITE_EMAIL, SITE_APP_URL: '' })
check('site builds with real settings', built.status === 0, built.status === 0 ? '' : (built.stderr || built.stdout).slice(-600))
if (built.status !== 0) process.exit(1)

// --- what the build wrote
const html = readFileSync(path.join(out, 'index.html'), 'utf8')
const notFoundHtml = readFileSync(path.join(out, '404.html'), 'utf8')
check('no settings placeholders left', !/%SITE_|%YEAR%/.test(html + notFoundHtml))
check('canonical and link-preview tags use the domain', html.includes(`<link rel="canonical" href="${SITE_URL}/"`) && html.includes(`content="${SITE_URL}/og.jpg"`))
check('contact address on the page', html.includes(`mailto:${SITE_EMAIL}`))
check('no "Sign in" without a dashboard address', !/>Sign in</.test(html))
check('robots.txt and sitemap.xml point at the domain',
  readFileSync(path.join(out, 'robots.txt'), 'utf8').includes(`${SITE_URL}/sitemap.xml`) &&
  readFileSync(path.join(out, 'sitemap.xml'), 'utf8').includes(`<loc>${SITE_URL}/</loc>`))
check('demo and link-preview image shipped', existsSync(path.join(out, 'demo', 'index.html')) && existsSync(path.join(out, 'og.jpg')))
check('the headline typeface is preloaded', /<link rel="preload" href="\/assets\/host-grotesk-latin-wght-normal-[\w-]+\.woff2" as="font"/.test(html))

// --- the investors page
const investorsHtml = readFileSync(path.join(out, 'investors', 'index.html'), 'utf8')
check('investors page built, no placeholders left', !/%SITE_|%YEAR%/.test(investorsHtml))
check('investors page: canonical, contact and links to the research',
  investorsHtml.includes(`<link rel="canonical" href="${SITE_URL}/investors/"`) &&
  investorsHtml.includes(`mailto:${SITE_EMAIL}`) &&
  /href="https:\/\/github\.com\/[^"]+\/blob\/main\/Financials\/unit-economics\.md"/.test(investorsHtml))
check('sitemap lists the investors page', readFileSync(path.join(out, 'sitemap.xml'), 'utf8').includes(`<loc>${SITE_URL}/investors/</loc>`))

// --- security headers for the static host (_headers, read by Netlify and Cloudflare Pages)
const headerRules = parseHeadersFile(readFileSync(path.join(out, '_headers'), 'utf8'))
const siteHeaders = headerRules.find((rule) => rule.pattern === '/*')?.headers ?? {}
const csp = siteHeaders['Content-Security-Policy'] ?? ''
const scriptSrc = /script-src[^;]*/.exec(csp)?.[0] ?? ''
const inlineHashes = [html, investorsHtml, notFoundHtml].flatMap((page) =>
  [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter(([, attrs, body]) => !/\bsrc=/.test(attrs) && body.trim())
    .map(([, , body]) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`))
check('_headers: scripts only from the site, each inline one allowed by its hash',
  inlineHashes.length > 0 && scriptSrc.startsWith("script-src 'self'") && !scriptSrc.includes('unsafe') &&
  inlineHashes.every((hash) => scriptSrc.includes(hash)), scriptSrc)
check('_headers: no framing by other sites, nosniff, HSTS',
  /frame-ancestors 'self'/.test(csp) && /object-src 'none'/.test(csp) &&
  siteHeaders['X-Content-Type-Options'] === 'nosniff' && /^max-age=\d+/.test(siteHeaders['Strict-Transport-Security'] ?? ''))
check('pilot form fields have length limits',
  ['f-name', 'f-org', 'f-email', 'f-message'].every((id) => new RegExp(`id="${id}"[^>]*maxlength="\\d+"`).test(html)))

// Served with those headers: every page below runs under the real policy, and
// anything it blocks shows up as a console error at the end.
const site = await serveStatic(out)
const browser = await launchBrowser()
const problems = []
let mailto = null
function watch(page, who) {
  page.on('console', (m) => m.type() === 'error' && problems.push(`[${who}] ${m.text().slice(0, 200)}`))
  page.on('pageerror', (e) => problems.push(`[${who}] page error: ${e.message.slice(0, 200)}`))
  page.on('requestfailed', (r) => {
    // A headless browser has no email app, so the pilot form's hand-over
    // "fails": that's where the message it wrote can be read back.
    if (r.url().startsWith('mailto:')) mailto = r.url()
    // Map tiles come from OpenFreeMap; the demo works without them.
    else if (!/openfreemap|openmaptiles/.test(r.url())) problems.push(`[${who}] request failed: ${r.url().slice(0, 120)}`)
  })
}
const scrollThrough = async (page) => {
  const height = await page.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < height; y += 500) {
    await page.evaluate((y) => window.scrollTo(0, y), y)
    await page.waitForTimeout(120)
  }
}

try {
  // --- desktop
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  watch(desktop, 'desktop')
  await desktop.goto(`${site.url}/`)
  await desktop.waitForTimeout(1500)
  check('landing page title', /Binlet/.test(await desktop.title()))
  check('headline visible', await desktop.locator('h1').isVisible())
  check('no sideways scrolling at 1440px', (await desktop.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0)
  const brokenAnchors = await desktop.evaluate(() =>
    [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).filter((h) => h.length > 1 && !document.querySelector(h)),
  )
  check('every in-page link has a target', brokenAnchors.length === 0, brokenAnchors.join(', '))
  await desktop.screenshot({ path: path.join(shots, 'desktop-hero.png') })

  // The hero's board joins the demo's simulation straight away.
  await desktop.waitForFunction(() => /live/i.test(document.querySelector('[data-board-state]')?.textContent), null, { timeout: 10000 }).catch(() => {})
  check('the hero board is live, fullest bin first',
    /live/i.test(await desktop.locator('[data-board-state]').textContent()) &&
    (await desktop.locator('[data-board-rows] tr').count()) === 8 &&
    (await desktop.locator('[data-board-rows] tr .b-name').first().textContent()).startsWith('Food court east'))
  // The entrance moves the photo's frame; the photo itself stays mirrored.
  check('the hero photo is mirrored, not turned over',
    (await desktop.locator('.hero-photo').evaluate((el) => getComputedStyle(el).transform)) === 'matrix(-1, 0, 0, 1, 0, 0)')

  // The demo frames load as the section comes near, not before.
  check('demo not loaded before it is needed', (await desktop.locator('.frame iframe').count()) === 0)
  await desktop.locator('#demo').scrollIntoViewIfNeeded()
  await desktop.waitForFunction(() => document.querySelectorAll('.frame.is-loaded').length === 2, null, { timeout: 15000 }).catch(() => {})
  check('both demo frames load on desktop', (await desktop.locator('.frame.is-loaded').count()) === 2)

  const dash = desktop.frameLocator('.demo-browser iframe')
  const phone = desktop.frameLocator('.demo-phone iframe')
  await dash.locator('.kpi-value').first().waitFor({ timeout: 10000 })
  await phone.locator('.work-row').first().waitFor({ timeout: 10000 })
  check('embedded demo has no demo bar or exit button',
    (await dash.locator('.demo-bar').count()) === 0 && !(await phone.locator('.worklist-logout').isVisible()))
  const first = (await phone.locator('.work-row .work-name').first().textContent()).trim()
  await phone.locator('.work-row .work-btn').first().click()
  await desktop.waitForTimeout(5800)
  // Emptied: 0%, or a point or two if its sensor has reported since.
  const fill = await dash.locator('.bin-card', { hasText: first }).locator('.fillbar-num').textContent().catch(() => '')
  check('a tap on the phone reaches the dashboard', parseInt(fill, 10) < 10, `${first} reads ${fill}`)
  // ...and the board at the top of the page: one simulation for all of them.
  const boardFill = await desktop.locator('[data-board-rows] tr', { hasText: first }).locator('.b-pct').textContent().catch(() => '')
  check('and the board at the top of the page', parseInt(boardFill, 10) < 10, `${first} reads ${boardFill}`)
  await desktop.locator('#demo').screenshot({ path: path.join(shots, 'desktop-demo.png') })

  // Pricing is arithmetic on the published prices.
  await desktop.locator('#calc-bins').fill('35')
  check('price calculator',
    (await desktop.locator('#calc-once').textContent()) === '$3,500' &&
    (await desktop.locator('#calc-month').textContent()) === '$350' &&
    (await desktop.locator('#calc-year').textContent()) === '$7,700')

  // The pilot form checks itself, then hands over to the email app.
  await desktop.locator('#pilot').scrollIntoViewIfNeeded()
  await desktop.locator('#pilot-form button[type=submit]').click()
  check('empty pilot form says what is missing',
    /fill in/i.test(await desktop.locator('#form-status').textContent()) &&
    (await desktop.evaluate(() => document.activeElement?.id)) === 'f-name')
  await desktop.locator('#f-name').fill('   ')
  await desktop.locator('#pilot-form button[type=submit]').click()
  check('a name of only spaces is not a name', (await desktop.evaluate(() => document.activeElement?.id)) === 'f-name')
  await desktop.locator('#f-name').fill('Sam Rivera')
  await desktop.locator('#f-org').fill('Example College')
  await desktop.locator('#f-email').fill('sam@example.org')
  await desktop.locator('#f-type').selectOption('Mall')
  await desktop.locator('#pilot-form button[type=submit]').click()
  await desktop.waitForTimeout(300)
  check('filled pilot form opens the email app', (await desktop.locator('#form-status').textContent()).includes(SITE_EMAIL))
  const mail = mailto ? new URL(mailto) : null
  check('the email is addressed and written',
    mail?.pathname === SITE_EMAIL &&
    /Example College/.test(mail.searchParams.get('subject')) &&
    /Sam Rivera[\s\S]*sam@example\.org[\s\S]*Mall/.test(mail.searchParams.get('body')), mailto?.slice(0, 120))

  await scrollThrough(desktop)
  await desktop.waitForTimeout(1200)
  // The calendar bars start flat and rise once seen: all of them, by now.
  const flat = await desktop.evaluate(() => [...document.querySelectorAll('.cal-bar')].filter((el) => el.getBoundingClientRect().height < 1).length)
  check('the calendars have drawn after scrolling through', flat === 0, `${flat} bars still flat`)
  // Everything the motion brings in has arrived, headings back to plain text.
  const arrived = await desktop.evaluate(() => ({
    hidden: [...document.querySelectorAll('[data-intro], [data-split], [data-reveal]')].filter((el) => getComputedStyle(el).opacity !== '1').length,
    split: document.querySelectorAll('.split-line').length,
  }))
  check('everything animated in has arrived after scrolling through', arrived.hidden === 0 && arrived.split === 0, JSON.stringify(arrived))
  await desktop.screenshot({ path: path.join(shots, 'desktop-full.png'), fullPage: true })

  // A question opens and closes (animated), ending as the browser would leave it.
  const question = desktop.locator('.faq details').first()
  await question.locator('summary').click()
  await desktop.waitForTimeout(700)
  const opened = await question.evaluate((d) => d.open && d.querySelector('.faq-a').offsetHeight > 40 && !d.querySelector('.faq-a').getAttribute('style'))
  await question.locator('summary').click()
  await desktop.waitForTimeout(600)
  check('a question opens and closes', opened && !(await question.evaluate((d) => d.open)))

  // --- the investors page
  check('the landing page links to the investors page (menu, about, footer)', (await desktop.locator('a[href="/investors/"]').count()) === 3)
  const ir = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  watch(ir, 'investors')
  const irResponse = await ir.goto(`${site.url}/investors/`)
  check('pages are served with the security headers', /frame-ancestors 'self'/.test(irResponse.headers()['content-security-policy'] ?? ''))
  check('investors page title and headline', /Investors/.test(await ir.title()) && (await ir.locator('h1').isVisible()))
  await scrollThrough(ir)
  await ir.waitForTimeout(1200)
  const irShown = await ir.evaluate(() => ({
    hidden: [...document.querySelectorAll('[data-intro], [data-split], [data-reveal]')].filter((el) => getComputedStyle(el).opacity !== '1').length,
    sideways: document.documentElement.scrollWidth - innerWidth,
  }))
  check('investors page: everything arrives, nothing scrolls sideways', irShown.hidden === 0 && irShown.sideways <= 0, JSON.stringify(irShown))
  await ir.screenshot({ path: path.join(shots, 'investors-full.png'), fullPage: true })
  await ir.close()
  const irPhone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  watch(irPhone, 'investors-mobile')
  await irPhone.goto(`${site.url}/investors/`)
  await irPhone.waitForTimeout(1000)
  check('investors page: no sideways scrolling on a phone', (await irPhone.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0)
  await scrollThrough(irPhone)
  await irPhone.screenshot({ path: path.join(shots, 'investors-mobile-full.png'), fullPage: true })
  await irPhone.close()

  // --- phone
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  watch(mobile, 'mobile')
  await mobile.goto(`${site.url}/`)
  await mobile.waitForTimeout(1200)
  check('no sideways scrolling on a phone', (await mobile.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0)
  await mobile.screenshot({ path: path.join(shots, 'mobile-hero.png') })
  await mobile.locator('#demo').scrollIntoViewIfNeeded()
  await mobile.waitForFunction(() => document.querySelector('.demo-phone .frame.is-loaded'), null, { timeout: 15000 }).catch(() => {})
  check('phone gets the crew demo only', (await mobile.locator('.demo-phone iframe').count()) === 1 && (await mobile.locator('.demo-browser iframe').count()) === 0)
  await mobile.locator('#demo').screenshot({ path: path.join(shots, 'mobile-demo.png') })
  await scrollThrough(mobile)
  await mobile.waitForTimeout(800)
  await mobile.screenshot({ path: path.join(shots, 'mobile-full.png'), fullPage: true })

  // --- the full-screen demo
  const full = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  watch(full, 'demo')
  await full.goto(`${site.url}/demo/`)
  await full.locator('.demo-bar').waitFor({ timeout: 10000 })
  check('full-screen demo says it is a demo', /Live demo/.test(await full.locator('.demo-bar').textContent()))
  check('demo links back to the site', (await full.locator('.demo-bar a', { hasText: 'Back to site' }).getAttribute('href')) === '/')
  await full.click('.nav-item[title="Map"]')
  await full.locator('.bin-pin').first().waitFor({ timeout: 10000 })
  check('demo map shows the bins', (await full.locator('.bin-pin').count()) >= 10)
  check('each demo page has its own address (in the #, since the demo is static files)', new URL(full.url()).hash === '#/map', full.url())
  await full.click('.nav-item[title="Dashboard"]')
  await full.locator('text=Food court east').first().click()
  await full.locator('.recharts-surface').waitFor({ timeout: 10000 })
  check("a demo bin opens on its own page, with its history chart", /^#\/bins\//.test(new URL(full.url()).hash) && (await full.locator('.recharts-surface').isVisible()))
  check('the demo bar stays usable with a bin open',
    await full.locator('.demo-bar button', { hasText: 'Reset' }).click({ timeout: 3000 }).then(() => true, () => false))
  await full.reload()
  await full.locator('.recharts-surface').waitFor({ timeout: 10000 }).catch(() => {})
  check("a demo bin's page survives a reload", await full.locator('.recharts-surface').isVisible())
  await full.goBack()
  await full.locator('.bin-card').first().waitFor({ timeout: 10000 }).catch(() => {})
  check('Back returns to the demo dashboard', (await full.locator('.bin-card').count()) > 0)
  await full.click('.nav-item:has-text("Crew worklist")')
  await full.locator('.work-row').first().waitFor()
  check('worklist route survives a reload', await full.reload().then(() => full.locator('.work-row').first().waitFor({ timeout: 10000 })).then(() => true, () => false))
  await full.locator('.demo-bar button', { hasText: 'Reset' }).click()
  await full.waitForTimeout(500)
  check('demo reset works', (await full.locator('.work-row').count()) > 0)

  // --- the map's code fails to download (lost signal, or an update replaced
  // it): the dashboard says so and keeps working, rather than going blank.
  const flaky = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await flaky.route(/MapView-[^/]*\.js$/, (route) => route.abort())
  await flaky.goto(`${site.url}/demo/`)
  await flaky.locator('.bin-card').first().waitFor({ timeout: 10000 })
  await flaky.click('.nav-item[title="Map"]')
  const mapFailed = await flaky.locator('[role=alert]', { hasText: "The map didn't load" }).waitFor({ timeout: 5000 }).then(() => true, () => false)
  await flaky.click('.nav-item[title="Dashboard"]')
  check('a map that fails to load says so, and the rest still works', mapFailed && (await flaky.locator('.bin-card').count()) > 0)
  await flaky.close()

  // --- a missing page
  const res = await fetch(`${site.url}/no-such-page`)
  check('unknown address gets the 404 page', res.status === 404 && /This bin is/.test(await res.text()))

  // --- reduced motion, no JavaScript, or a script that never arrives: everything still shows
  const allShown = () => [...document.querySelectorAll('[data-intro], [data-split], [data-reveal]')].every((el) => getComputedStyle(el).opacity === '1')
  const calm = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  await calm.goto(`${site.url}/`)
  await calm.waitForTimeout(700)
  check('reduced motion: everything shows at once', await calm.evaluate(allShown))
  const stalled = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await stalled.route(/\/assets\/main-[^/]*\.js$/, (route) => route.abort())
  await stalled.goto(`${site.url}/`)
  await stalled.waitForTimeout(4500)
  check('if the script fails to load, the page shows after 4 seconds', await stalled.evaluate(allShown))
  await stalled.close()
  const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } })
  const plain = await noJs.newPage()
  await plain.goto(`${site.url}/`)
  check('without JavaScript the board and calendars are there',
    await plain.evaluate(() =>
      document.querySelectorAll('[data-board-rows] tr').length === 8 &&
      document.querySelectorAll('.cal-day').length === 56 &&
      [...document.querySelectorAll('.cal-bar')].every((el) => el.getBoundingClientRect().height >= 1)))

  check('no console errors, page errors or failed requests', problems.length === 0, problems.slice(0, 5).join(' | '))
} finally {
  await browser.close()
  await site.close()
}

console.log(`\nScreenshots: ${shots}`)
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
if (!failures) rmSync(out, { recursive: true, force: true })
process.exit(failures ? 1 : 0)
