// Shared by the browser checks in this folder.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'

/** Headless Edge or Chrome, whichever is installed (or BINSIGHT_E2E_BROWSER). */
export async function launchBrowser() {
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

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
}

/**
 * Serves a folder the way a static host does (Netlify, Cloudflare Pages,
 * GitHub Pages): folders answer with their index.html, anything missing with
 * 404.html. Resolves to { url, close }.
 */
export function serveStatic(dir, port = 0) {
  const root = path.resolve(dir)
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let file = path.join(root, pathname)
    if (!file.startsWith(root)) {
      res.writeHead(403).end()
      return
    }
    try {
      if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html')
      const body = await readFile(file)
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      const notFound = await readFile(path.join(root, '404.html')).catch(() => null)
      res.writeHead(404, { 'Content-Type': TYPES['.html'] })
      res.end(notFound ?? 'Not found')
    }
  })
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}
