import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import config from './site.config.js'
import { createSimulation } from '../src/demo/simulation.js'
import { matrixHtml, needsEmptying, rowsHtml } from './src/board.js'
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
    problems.push(`url: your domain with https://, e.g. 'https://binsight.ca' (now: '${site.url}')`)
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
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site.url}/</loc></url>\n</urlset>\n`,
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

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

export default defineConfig(({ command, mode }) => {
  // Only the local preview ever links to localhost: a build is for the domain.
  const site = settings({ localDashboard: command === 'serve' && mode === 'dashboard' })
  return {
    plugins: [siteSettings(site)],
    define: {
      __SITE_EMAIL__: JSON.stringify(site.email || 'pilots@example.com'),
    },
    server: { port: 5174 },
    preview: { port: 5174 },
    build: {
      outDir: 'dist',
      rollupOptions: { input: { main: 'index.html', notFound: '404.html' } },
    },
  }
})
