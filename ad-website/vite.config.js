import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import config from './site.config.js'

// The website builds on its own; the only thing it takes from the dashboard is
// the demo's build output in public/demo/ (made by `npm run build:demo` in the
// repo root, which `npm run build:site` runs first).

const site = {
  ...config,
  url: (process.env.SITE_URL || config.url).replace(/\/+$/, ''),
  email: process.env.SITE_EMAIL || config.email,
  appUrl: process.env.SITE_APP_URL || config.appUrl,
}

function check({ building }) {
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

function siteSettings() {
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
      check({ building })
    },
    configureServer(server) {
      server.middlewares.use(serveDemoPage)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveDemoPage)
    },
    transformIndexHtml(html) {
      const v = values()
      // <!-- if:app --> … <!-- /if:app --> only stays when there's a dashboard to sign in to.
      html = html.replace(/<!-- if:app -->([\s\S]*?)<!-- \/if:app -->/g, (_, inner) => (v.SITE_APP_URL ? inner : ''))
      return html.replace(/%(SITE_NAME|SITE_URL|SITE_EMAIL|SITE_APP_URL|YEAR)%/g, (_, key) => escapeHtml(v[key]))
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

export default defineConfig({
  plugins: [siteSettings()],
  define: {
    __SITE_EMAIL__: JSON.stringify(site.email || 'pilots@example.com'),
  },
  server: { port: 5174 },
  preview: { port: 5174 },
  build: {
    outDir: 'dist',
    rollupOptions: { input: { main: 'index.html', notFound: '404.html' } },
  },
})
