import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import config from './site.config.js'
import { createSimulation } from '../src/demo/simulation.js'
import { matrixHtml, needsEmptying, rowsHtml } from './src/board.js'
import { sensorFacesHtml, sensorHeroHtml } from './src/sensor.js'
import { calendars } from './build/calendar.js'

// The website builds on its own; the only thing it takes from the dashboard is
// the demo's build output in public/demo/ (made by `npm run build:demo` in the
// repo root, which `npm run build:site` runs first).

// Where `npm run dev` (repo root) serves the real dashboard. `npm run
// site:dashboard` starts it alongside the website and points "Sign in" here,
// to try the real app, simulated bins included, from the site.
const LOCAL_DASHBOARD = 'http://localhost:5173'

function settings({ localDashboard }) {
  return {
    ...config,
    url: (process.env.SITE_URL || config.url).replace(/\/+$/, ''),
    email: process.env.SITE_EMAIL || config.email,
    appUrl: process.env.SITE_APP_URL || (localDashboard ? LOCAL_DASHBOARD : config.appUrl),
  }
}

function check(site, { building }) {
  const problems = []
  if (!/^https?:\/\/[^/\s]+\.[^/\s]+$/.test(site.url)) {
    problems.push(`url: your domain with https://, e.g. 'https://binlet.ca' (now: '${site.url}')`)
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(site.email)) {
    problems.push(`email: where pilot requests should go (now: '${site.email}')`)
  }
  if (site.appUrl && !/^https?:\/\//.test(site.appUrl)) {
    problems.push(`appUrl: a full address starting with https://, or '' (now: '${site.appUrl}')`)
  }
  if (!existsSync(new URL('./public/demo/index.html', import.meta.url))) {
    problems.push('the demo is missing: run `npm run build:site` or `npm run site` from the repo root')
  }
  if (!problems.length) return
  const message = `Fill in ad-website/site.config.js:\n  - ${problems.join('\n  - ')}`
  if (building) throw new Error(message)
  console.warn(`\n[site] ${message}\n(Fine for local preview; \`npm run build:site\` will refuse.)\n`)
}

// Markup the page is built with rather than written by hand: the hero board
// starts from the demo's own fleet (the same simulation the demo runs), and
// the calendar counts are counted, not typed.
function generated() {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const now = Date.now()
  const fleet = createSimulation({ random, now: () => now }).snapshot()
  const cal = calendars()
  return {
    blocks: {
      'board-rows': rowsHtml(fleet, now),
      matrix: matrixHtml(fleet),
      'calendar-fixed': cal.fixed.html,
      'calendar-sensor': cal.sensor.html,
      'sensor-hero': sensorHeroHtml(),
      'sensor-faces': sensorFacesHtml(),
    },
    values: {
      FLEET_COUNT: fleet.length,
      FLEET_NEED: fleet.filter(needsEmptying).length,
      FIXED_PICKUPS: cal.fixed.pickups,
      FIXED_AVG: cal.fixed.average,
      FIXED_OVER: cal.fixed.overflows,
      SENSOR_PICKUPS: cal.sensor.pickups,
      SENSOR_AVG: cal.sensor.average,
      SENSOR_OVER: cal.sensor.overflows,
    },
  }
}

function siteSettings(site) {
  let building = false
  // Stand-ins for local preview only; a build never gets here without the real ones.
  const values = () => ({
    SITE_NAME: site.name,
    SITE_URL: site.url || 'http://localhost:5174',
    SITE_EMAIL: site.email || 'pilots@example.com',
    SITE_APP_URL: site.appUrl,
    SITE_REPO_URL: site.repoUrl,
    YEAR: String(new Date().getFullYear()),
  })
  return {
    name: 'site-settings',
    configResolved(resolved) {
      building = resolved.command === 'build'
      check(site, { building })
      if (!building && site.appUrl) console.log(`\n[site] "Sign in" opens the dashboard at ${site.appUrl}\n`)
    },
    configureServer(server) {
      server.middlewares.use(serveDemoPage)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveDemoPage)
    },
    transformIndexHtml(html) {
      const { blocks, values: counts } = generated()
      const v = { ...values(), ...counts }
      // <!-- if:app --> … <!-- /if:app --> only stays when there's a dashboard to sign in to.
      html = html.replace(/<!-- if:app -->([\s\S]*?)<!-- \/if:app -->/g, (_, inner) => (v.SITE_APP_URL ? inner : ''))
      // <!-- build:name --> is replaced with markup made in generated().
      html = html.replace(/<!-- build:([a-z-]+) -->/g, (match, name) => blocks[name] ?? match)
      return html.replace(/%([A-Z_]+)%/g, (match, key) => (key in v ? escapeHtml(v[key]) : match))
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nDisallow: /demo/\n\nSitemap: ${site.url}/sitemap.xml\n` })
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source:
          '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          `  <url><loc>${site.url}/</loc></url>\n  <url><loc>${site.url}/investors/</loc></url>\n</urlset>\n`,
      })
    },
  }
}

// Static hosts answer /demo/ with demo/index.html. Vite's own servers would
// answer it with the landing page (their single-page-app fallback), so local
// previews serve the demo's page themselves.
const DEMO_PAGE = new URL('./public/demo/index.html', import.meta.url)
function serveDemoPage(req, res, next) {
  const [pathname, query] = req.url.split('?')
  if (pathname === '/demo') {
    res.writeHead(301, { Location: `/demo/${query ? `?${query}` : ''}` })
    return res.end()
  }
  if (pathname !== '/demo/' && pathname !== '/demo/index.html') return next()
  if (!existsSync(DEMO_PAGE)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('The demo is not built. Run `npm run site` from the repo root.')
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(readFileSync(DEMO_PAGE))
}

// Security headers for the published site, written to dist/_headers, the file
// Netlify and Cloudflare Pages read (a static host can't send headers any
// other way). The same policy the dashboard's own server sends
// (server/index.js), loosened only where the site needs it: the demo is
// framed by the landing page, so framing is same-site rather than refused.
// Scripts come from the site itself; the one inline script (index.html's
// first-paint class) is allowed by its hash, worked out from the built pages
// so an edit to it can't silently break the policy.
const POLICY = (scriptHashes) =>
  [
    "default-src 'self'",
    `script-src 'self'${scriptHashes.map((h) => ` '${h}'`).join('')}`,
    // GSAP, React and the map set inline style attributes.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://tiles.openfreemap.org",
    "font-src 'self' data:",
    // The demo's map fetches vector tiles and glyphs.
    "connect-src 'self' https://tiles.openfreemap.org",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ')

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return htmlFiles(file)
    return entry.name.endsWith('.html') ? [file] : []
  })
}

function securityHeaders() {
  let outDir
  return {
    name: 'security-headers',
    apply: 'build',
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir)
    },
    closeBundle() {
      const hashes = new Set()
      for (const file of htmlFiles(outDir)) {
        const html = readFileSync(file, 'utf8')
        for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
          if (/\bsrc=/.test(attrs) || /type=["']?(importmap|application\/(ld\+)?json)/.test(attrs) || !body.trim()) continue
          hashes.add(`sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}`)
        }
      }
      const headers = [
        '/*',
        `  Content-Security-Policy: ${POLICY([...hashes])}`,
        '  X-Frame-Options: SAMEORIGIN',
        '  X-Content-Type-Options: nosniff',
        '  Referrer-Policy: strict-origin-when-cross-origin',
        '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        '  Cross-Origin-Opener-Policy: same-origin',
        '  Strict-Transport-Security: max-age=31536000',
        // Hashed file names never change content: keep them for a year.
        // (Not /demo/assets: the demo's worker.js keeps a fixed name.)
        '/assets/*',
        '  Cache-Control: public, max-age=31536000, immutable',
        '',
      ].join('\n')
      writeFileSync(path.join(outDir, '_headers'), headers)
    },
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

export default defineConfig(({ command, mode }) => {
  // Only the local preview ever links to localhost: a build is for the domain.
  const site = settings({ localDashboard: command === 'serve' && mode === 'dashboard' })
  return {
    plugins: [siteSettings(site), securityHeaders()],
    define: {
      __SITE_EMAIL__: JSON.stringify(site.email || 'pilots@example.com'),
    },
    server: { port: 5174 },
    preview: { port: 5174 },
    build: {
      outDir: 'dist',
      rollupOptions: { input: { main: 'index.html', investors: 'investors/index.html', notFound: '404.html' } },
    },
  }
})
