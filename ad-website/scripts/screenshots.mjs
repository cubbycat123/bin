// Takes the product screenshots the website shows, from the live demo, so
// they're always of the real app rather than mock-ups. Re-run after changing
// the dashboard's look:
//
//   npm run site:screenshots      (from the repo root; builds the demo first)
//
// Writes WebP images to ad-website/src/assets/ and the link-preview image to
// ad-website/public/og.jpg. Uses your installed Edge or Chrome.

import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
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

  console.log('bin detail')
  await desktop.click('text=Food court east')
  await desktop.waitForSelector('.recharts-surface')
  await desktop.waitForTimeout(500)
  const panel = await desktop.locator('.detail-panel').boundingBox()
  await save(desktop, 'detail', await desktop.screenshot({ clip: { ...panel, height: Math.min(panel.height, 560) } }), [880])
  await desktop.keyboard.press('Escape')

  console.log('alerts')
  await desktop.click('button[title="Alerts"]')
  await desktop.waitForTimeout(400)
  // Lists are narrower than the screen: crop to them, not the empty space beside.
  const alerts = await desktop.locator('.content').boundingBox()
  await save(desktop, 'alerts', await desktop.screenshot({ clip: { ...alerts, width: 640, height: 430 } }), [1280])

  console.log('route')
  await desktop.click('button[title="Route"]')
  await desktop.waitForTimeout(400)
  const route = await desktop.locator('.content').boundingBox()
  await save(desktop, 'route', await desktop.screenshot({ clip: { ...route, width: 640, height: 470 } }), [1280])

  console.log('map')
  await desktop.click('button[title="Map"]')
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
  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await card.setContent(`<!doctype html>
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@500;600&family=Instrument+Serif:ital@1&display=block" rel="stylesheet">
    <style>
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; font-family: 'Inter Tight', sans-serif;
        background: linear-gradient(180deg, #dfe6e1 0%, #eee5d4 55%, #f3efe6 100%); color: #17231b; }
      .brand { position: absolute; top: 56px; left: 64px; display: flex; gap: 12px; align-items: center; font-weight: 600; font-size: 28px; }
      .brand span { width: 40px; height: 40px; border-radius: 10px; background: #1f3b2b; display: grid; place-items: center; }
      h1 { position: absolute; top: 150px; left: 64px; width: 560px; margin: 0; font-size: 68px; line-height: 1.02; font-weight: 600; letter-spacing: -0.035em; }
      h1 em { font-family: 'Instrument Serif', serif; font-weight: 400; letter-spacing: -0.01em; color: #2c5039; }
      p { position: absolute; top: 368px; left: 64px; width: 500px; margin: 0; font-size: 24px; line-height: 1.35; color: #3b4a40; }
      img { position: absolute; left: 660px; top: 110px; width: 900px; border-radius: 14px;
        box-shadow: 0 30px 60px -20px rgb(23 35 27 / 0.35), 0 0 0 1px rgb(23 35 27 / 0.08); }
    </style>
    <div class="brand"><span><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#f3efe6" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 10h11.6l-1.15 10a2 2 0 0 1-2 1.8H9.35a2 2 0 0 1-2-1.8L6.2 10Z"/><path d="M4.5 10h15"/><path d="M9.7 5.6a3.6 3.6 0 0 1 4.6 0"/><path d="M8 3.2a6.6 6.6 0 0 1 8 0"/></svg></span>${config.name}</div>
    <h1>Empty the bins that are <em>actually full.</em></h1>
    <p>Fill-level sensors and a crew worklist for campuses, malls, venues and hospitals.</p>
    <img src="data:image/png;base64,${dashboardPng.toString('base64')}">`)
  await card.evaluate(() => document.fonts.ready)
  await card.waitForTimeout(300)
  writeFileSync(path.join(site, 'public', 'og.jpg'), await card.screenshot({ type: 'jpeg', quality: 88 }))
  console.log('  public/og.jpg')
} finally {
  await browser.close()
  await server.close()
}
