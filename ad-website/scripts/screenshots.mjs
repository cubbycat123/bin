// Takes the product screenshots the website shows, from the live demo, so
// they're always of the real app rather than mock-ups. Re-run after changing
// the dashboard's look:
//
//   npm run site:screenshots      (from the repo root; builds the demo first)
//
// Writes WebP images to ad-website/src/assets/ and the link-preview image to
// ad-website/public/og.jpg. Uses your installed Edge or Chrome.

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser, serveStatic } from '../../test/e2e/helpers.mjs'
import config from '../site.config.js'

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const assets = path.join(site, 'src', 'assets')
mkdirSync(assets, { recursive: true })
if (!existsSync(path.join(site, 'public', 'demo', 'index.html'))) {
  console.error('No demo build in ad-website/public/demo. Run `npm run site:screenshots` from the repo root.')
  process.exit(1)
}

const server = await serveStatic(path.join(site, 'public'))
const browser = await launchBrowser()

// Screenshots come out of the browser as PNG; the browser's own encoder turns
// them into WebP at each width the page asks for.
async function toWebp(page, png, widths, quality = 0.86) {
  return page.evaluate(
    async ({ b64, widths, quality }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const out = []
      for (const width of widths) {
        const canvas = new OffscreenCanvas(width, Math.round((bitmap.height * width) / bitmap.width))
        const ctx = canvas.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        out.push({ width, height: canvas.height, b64: btoa(binary) })
      }
      return out
    },
    { b64: png.toString('base64'), widths, quality },
  )
}

async function save(page, name, png, widths) {
  for (const { width, height, b64 } of await toWebp(page, png, widths)) {
    const file = path.join(assets, `${name}-${width}.webp`)
    writeFileSync(file, Buffer.from(b64, 'base64'))
    console.log(`  ${path.relative(site, file)}  ${width}×${height}`)
  }
}

// The demo as the website's own frames show it: no demo bar, no "Exit demo".
async function openDemo(page, query = '') {
  await page.goto(`${server.url}/demo/${query}`)
  await page.waitForSelector(query.includes('crew') ? '.work-row' : '.kpi-value')
  await page.evaluate(() => {
    document.querySelector('.demo-bar')?.remove()
    document.documentElement.classList.replace('has-demo-bar', 'demo-embedded')
  })
  await page.waitForTimeout(600)
}

try {
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })

  console.log('dashboard')
  await openDemo(desktop)
  const dashboardPng = await desktop.screenshot()
  await save(desktop, 'dashboard', dashboardPng, [1280, 2560])

  console.log("bin's page")
  await desktop.click('text=Food court east')
  await desktop.waitForSelector('.recharts-surface')
  await desktop.waitForTimeout(500)
  // The bin's own page, from its back link down to the end of its details.
  const page = await desktop.locator('.bin-page').boundingBox()
  await save(desktop, 'detail', await desktop.screenshot({ clip: { ...page, height: Math.min(page.height, 560) } }), [880])
  await desktop.goBack()

  console.log('map')
  await desktop.click('.nav-item[title="Map"]')
  await desktop.waitForSelector('.bin-pin')
  // Tiles stream in from OpenFreeMap; give them a moment.
  await desktop.waitForLoadState('networkidle').catch(() => {})
  await desktop.waitForTimeout(2500)
  const map = await desktop.locator('.map-wrap').boundingBox()
  await save(desktop, 'map', await desktop.screenshot({ clip: map }), [1000, 2000])

  console.log('crew worklist')
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 })
  await openDemo(phone, '?role=crew')
  await save(phone, 'worklist', await phone.screenshot(), [390, 780])

  console.log('link preview (og.jpg)')
  // The site's own fonts, embedded, so the card matches the page exactly.
  const font = (pkg, file) =>
    `data:font/woff2;base64,${readFileSync(path.join(site, 'node_modules', pkg, 'files', file)).toString('base64')}`
  // The hero, in miniature: the photo, the headline, the dashboard.
  const photo = readFileSync(path.join(assets, 'photos', 'park-path-1600.webp')).toString('base64')
  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await card.setContent(`<!doctype html>
    <style>
      @font-face { font-family: 'Host Grotesk'; font-weight: 300 800; src: url(${font('@fontsource-variable/host-grotesk', 'host-grotesk-latin-wght-normal.woff2')}); }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #11251a; color: #fff; font-family: 'Host Grotesk', sans-serif; }
      .photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 62%; transform: scaleX(-1); }
      .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgb(8 22 13 / 0.8), rgb(8 22 13 / 0.45) 50%, rgb(8 22 13 / 0.15)); }
      .logo { position: absolute; top: 56px; left: 64px; display: flex; align-items: center; gap: 12px; font-size: 28px; font-weight: 600; letter-spacing: -0.02em; }
      .logo span { width: 44px; height: 44px; border-radius: 12px; background: #f2f5ef; display: grid; place-items: center; }
      h1 { position: absolute; top: 160px; left: 64px; width: 560px; margin: 0; font-size: 76px; font-weight: 500; letter-spacing: -0.035em; line-height: 1; }
      p { position: absolute; top: 432px; left: 64px; width: 470px; margin: 0; font-size: 23px; line-height: 1.4; color: rgb(255 255 255 / 0.82); }
      .shot { position: absolute; left: 680px; top: 120px; width: 820px; border-radius: 18px; box-shadow: 0 30px 70px -30px rgb(0 0 0 / 0.6); }
    </style>
    <img class="photo" src="data:image/webp;base64,${photo}">
    <div class="shade"></div>
    <div class="logo"><span><svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M3.5 5h17" stroke="#11251a" stroke-width="2.2"/><path d="M5.5 7.6h13l-1.25 12.2a1.6 1.6 0 0 1-1.6 1.45H8.35a1.6 1.6 0 0 1-1.6-1.45Z" fill="#11251a"/><path d="M7.8 12h8.4" stroke="#3f9a51" stroke-width="2.4"/></svg></span>${config.name}</div>
    <h1>Empty the bins that are actually full.</h1>
    <p>A sensor in each bin. One list for the crew, fullest first.</p>
    <img class="shot" src="data:image/png;base64,${dashboardPng.toString('base64')}">`)
  await card.evaluate(() => document.fonts.ready)
  await card.waitForTimeout(300)
  writeFileSync(path.join(site, 'public', 'og.jpg'), await card.screenshot({ type: 'jpeg', quality: 88 }))
  console.log('  public/og.jpg')
} finally {
  await browser.close()
  await server.close()
}
