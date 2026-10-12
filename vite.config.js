import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'

const root = path.dirname(fileURLToPath(import.meta.url))
const DATA_SOURCE = normalizePath(path.join(root, 'src', 'dataSource.js'))
const DEMO_DATA_SOURCE = normalizePath(path.join(root, 'src', 'demo', 'dataSource.js'))

// `--mode demo` builds the website's live demo: the real dashboard and crew
// worklist with src/dataSource.js swapped for an in-browser simulation, so it
// needs no server and no password. It's published inside the website, at
// /demo/ (see ad-website/).
function demoBuild() {
  return {
    name: 'binsight-demo',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!/(^|\/)dataSource(\.js)?$/.test(source)) return null
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      return resolved && normalizePath(resolved.id) === DATA_SOURCE ? DEMO_DATA_SOURCE : null
    },
    transformIndexHtml: (html) =>
      html
        .replace(/<title>[^<]*<\/title>/, '<title>BinSight · Live demo</title>')
        // The website is the page to find; this is a part of it.
        .replace('</head>', '  <meta name="robots" content="noindex" />\n  </head>'),
  }
}

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo'
  return {
    plugins: [react(), demo && demoBuild()],
    base: demo ? '/demo/' : '/',
    publicDir: demo ? false : 'public',
    build: demo ? { outDir: 'ad-website/public/demo', emptyOutDir: true } : {},
    worker: {
      format: 'es',
      // The demo's simulation runs in assets/worker.js. A fixed name (no
      // content hash) lets the website's own page join the same simulation:
      // its live board then shows the same bins as the demo frames.
      ...(demo && { rollupOptions: { output: { entryFileNames: 'assets/[name].js' } } }),
    },
    // Only the app's own page. Left to itself, Vite looks through every HTML
    // file in the project for libraries to prepare, trips over the 3D sensor
    // page (public/sensor-mount.html loads three.js from a CDN) and then
    // prepares none, so `npm run dev` loaded slowly and reloaded itself.
    optimizeDeps: { entries: ['index.html'] },
    server: {
      proxy: {
        // Forwards to server/index.js during `npm run dev` so the browser can
        // always call same-origin /api and /ws regardless of data source.
        '/api': 'http://localhost:8787',
        '/ws': { target: 'ws://localhost:8787', ws: true },
      },
    },
  }
})
