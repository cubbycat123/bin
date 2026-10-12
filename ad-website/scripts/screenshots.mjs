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

  console.log('bin detail')
  await desktop.click('text=Food court east')
  await desktop.waitForSelector('.recharts-surface')
  await desktop.waitForTimeout(500)
  const panel = await desktop.locator('.detail-panel').boundingBox()
  await save(desktop, 'detail', await desktop.screenshot({ clip: { ...panel, height: Math.min(panel.height, 560) } }), [880])
  await desktop.keyboard.press('Escape')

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
  // The site's own fonts, embedded, so the card matches the page exactly.
  const font = (pkg, file) =>
    `data:font/woff2;base64,${readFileSync(path.join(site, 'node_modules', pkg, 'files', file)).toString('base64')}`
  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await card.setContent(`<!doctype html>
    <style>
      @font-face { font-family: 'Big Shoulders'; font-weight: 100 900; src: url(${font('@fontsource-variable/big-shoulders', 'big-shoulders-latin-opsz-normal.woff2')}); }
      @font-face { font-family: 'Plex Mono'; font-weight: 500; src: url(${font('@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-500-normal.woff2')}); }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #fff; color: #121212; }
      .band { position: absolute; inset: 0 0 auto; height: 52px; padding: 0 64px; display: flex; align-items: center; gap: 22px;
        background: #121212; color: #fff; font: 500 17px 'Plex Mono', monospace; letter-spacing: 0.08em; text-transform: uppercase; }
      .band b { font-weight: 500; color: #ffd100; }
      h1 { position: absolute; top: 112px; left: 60px; width: 600px; margin: 0; font: 800 132px/0.9 'Big Shoulders', sans-serif; }
      p { position: absolute; top: 502px; left: 64px; width: 470px; margin: 0; font: 500 19px/1.5 'Plex Mono', monospace; color: #4a4a46; }
      img { position: absolute; left: 690px; top: 112px; width: 860px; border: 2px solid #121212; }
    </style>
    <div class="band"><b>${config.name}</b><span>Fill-level sensors for facility waste bins</span></div>
    <h1>Empty the full bins first.</h1>
    <p>A sensor in each bin. One list for the crew, fullest first.</p>
    <img src="data:image/png;base64,${dashboardPng.toString('base64')}">`)
  await card.evaluate(() => document.fonts.ready)
  await card.waitForTimeout(300)
  writeFileSync(path.join(site, 'public', 'og.jpg'), await card.screenshot({ type: 'jpeg', quality: 88 }))
  console.log('  public/og.jpg')
} finally {
  await browser.close()
  await server.close()
}
