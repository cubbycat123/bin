// Draws a 3MF as a coloured picture with inked edges, so a part can be looked
// at without opening a slicer.
//
//   node drawings/preview.mjs bl100-assembly.3mf
//   node drawings/preview.mjs bl100-case.3mf --under
//   node drawings/preview.mjs bl100-pod.3mf --eye=16,-20,8.4 --out=shot.png
//
// Writes a .png beside the model. Each object is filled in its own colour from
// the 3MF and lit from the upper left; on top of that go the outlines — the
// silhouette, the creases where two faces meet at an angle, and wherever one
// object passes in front of another. Those outlines are what stop a render
// reading as a grey block.
//
// Uses playwright-core with the Edge that ships with Windows, the same way
// make-sheet.mjs makes the PDF.

import { createRequire } from 'node:module'
import { inflateRawSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))

const CREASE = Math.cos((22 * Math.PI) / 180) // sharper than this gets an outline

// ---- reading the file ------------------------------------------------------

/** Pull one entry out of a zip written with known sizes and deflate. */
function unzip(buf, want) {
  let at = 0
  while (at + 30 <= buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const nameLen = buf.readUInt16LE(at + 26)
    const extraLen = buf.readUInt16LE(at + 28)
    const size = buf.readUInt32LE(at + 18)
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8')
    const start = at + 30 + nameLen + extraLen
    if (name === want) return inflateRawSync(buf.subarray(start, start + size))
    at = start + size
  }
  throw new Error(`${want} is not in this file`)
}

function readThreeMF(file) {
  const xml = unzip(readFileSync(file), '3D/3dmodel.model').toString('utf8')
  const colours = [...xml.matchAll(/<m:color color="#([0-9A-Fa-f]{6})/g)].map((m) => `#${m[1]}`)
  const objects = []
  for (const block of xml.split('<object ').slice(1)) {
    const name = block.match(/name="([^"]*)"/)?.[1] ?? 'part'
    const pindex = Number(block.match(/pindex="(\d+)"/)?.[1] ?? 0)
    const vertices = [...block.matchAll(/<vertex x="([-\d.e]+)" y="([-\d.e]+)" z="([-\d.e]+)"/g)].map(
      (m) => [Number(m[1]), Number(m[2]), Number(m[3])],
    )
    const faces = [...block.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map((m) => [
      Number(m[1]), Number(m[2]), Number(m[3]),
    ])
    objects.push({ name, colour: colours[pindex] ?? '#888888', vertices, faces })
  }
  return objects
}

// ---- geometry --------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
function unit(v) {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16)
  const mix = (c) => Math.round(Math.min(255, Math.max(0, c * k)))
  return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`
}

// ---- the drawing -----------------------------------------------------------

function render(objects, { under, from }) {
  const up = under ? -1 : 1
  let project
  let eye
  if (from) {
    // Look from an arbitrary direction, so a render can be lined up against
    // someone else's camera. Orthographic rather than perspective, which is
    // near enough for comparing shapes.
    eye = unit(from)
    const right = unit(cross([0, 0, 1], eye))
    const top = cross(eye, right)
    project = (p) => [dot(p, right), -dot(p, top)]
  } else {
    const C = Math.cos(Math.PI / 6)
    const S = Math.sin(Math.PI / 6)
    project = ([x, y, z]) => [(x - y) * C, (x + y) * S - z * up]
    eye = unit([1, 1, up])
  }
  const light = unit([-0.4, -0.6, 0.85 * up])

  // One drawable per visible triangle, carrying its own inked edges. They are
  // painted back to front together, so a nearer face hides the edges behind
  // it. Inking every edge in a pass of its own would draw the inside of the
  // case straight through its walls.
  const drawables = []
  const ghostLines = [] // bought-in parts: outline only, dotted, over the top

  for (const obj of objects) {
    const ghost = /not printed/i.test(obj.name)
    const normals = obj.faces.map(([a, b, c]) =>
      unit(cross(sub(obj.vertices[b], obj.vertices[a]), sub(obj.vertices[c], obj.vertices[a]))),
    )
    const front = normals.map((n) => dot(n, eye) > 0.0001)

    // An edge gets inked when it is the silhouette, a crease, or unshared.
    const edges = new Map()
    obj.faces.forEach((f, i) => {
      for (let k = 0; k < 3; k++) {
        const a = f[k]
        const b = f[(k + 1) % 3]
        const key = a < b ? `${a},${b}` : `${b},${a}`
        const seen = edges.get(key)
        if (seen) seen.push(i)
        else edges.set(key, [i])
      }
    })
    const inked = new Set()
    for (const [key, tris] of edges) {
      let ink = false
      if (tris.length !== 2) ink = tris.some((t) => front[t])
      else {
        const [p, q] = tris
        if (front[p] !== front[q]) ink = true // silhouette
        else if (front[p] && dot(normals[p], normals[q]) < CREASE) ink = true // crease
      }
      if (ink) inked.add(key)
    }

    // A part that is fitted rather than printed is drawn as its outline only,
    // so you can see where it goes without it looking like something to slice.
    if (ghost) {
      for (const key of inked) {
        const [a, b] = key.split(',').map(Number)
        ghostLines.push([obj.vertices[a], obj.vertices[b]])
      }
      continue
    }

    obj.faces.forEach((f, i) => {
      if (!front[i]) return
      const pts = f.map((v) => obj.vertices[v])
      const lines = []
      for (let k = 0; k < 3; k++) {
        const a = f[k]
        const b = f[(k + 1) % 3]
        const key = a < b ? `${a},${b}` : `${b},${a}`
        if (inked.has(key)) lines.push([obj.vertices[a], obj.vertices[b]])
      }
      drawables.push({
        pts,
        lines,
        // Where two solids overlap they leave faces in the same plane — the
        // cap of a bevel buried in the slab behind it, say. Nudging the depth
        // by how squarely a face meets the camera breaks the tie towards the
        // outside surface instead of letting them flicker against each other.
        depth: pts.reduce((s, p) => s + dot(p, eye), 0) / 3 + 0.015 * dot(normals[i], eye),
        fill: shade(obj.colour, 0.55 + 0.58 * Math.max(0, dot(normals[i], light))),
      })
    })
  }

  drawables.sort((a, b) => a.depth - b.depth)

  const flat = [...drawables.flatMap((d) => d.pts), ...ghostLines.flat()].map(project)
  const xs = flat.map((p) => p[0])
  const ys = flat.map((p) => p[1])
  const pad = 6
  const minX = Math.min(...xs) - pad
  const minY = Math.min(...ys) - pad
  const w = Math.max(...xs) - minX + pad
  const h = Math.max(...ys) - minY + pad

  const at = (p) => project(p).map((n) => n.toFixed(2))
  const body = drawables
    .map((d) => {
      const poly = `<polygon points="${d.pts.map((p) => at(p).join(',')).join(' ')}" fill="${d.fill}" stroke="${d.fill}" stroke-width="0.04"/>`
      if (!d.lines.length) return poly
      const path = d.lines.map(([a, b]) => `M${at(a).join(' ')}L${at(b).join(' ')}`).join('')
      return `${poly}<path d="${path}"/>`
    })
    .join('')

  const ghosts = ghostLines
    .map(([a, b]) => `M${at(a).join(' ')}L${at(b).join(' ')}`)
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" viewBox="${minX.toFixed(2)} ${minY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}">
  <g fill="none" stroke="#101b14" stroke-width="0.16" stroke-linecap="round">${body}</g>
  <g fill="none" stroke="#101b14" stroke-width="0.14" stroke-dasharray="0.5 0.55" stroke-linecap="round" opacity="0.62"><path d="${ghosts}"/></g>
</svg>`
}

// ---- run it ----------------------------------------------------------------

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--')) ?? 'bl100-assembly.3mf'
const under = args.includes('--under')
// --eye x,y,z looks from that direction instead of the usual isometric
const eyeArg = args.find((a) => a.startsWith('--eye='))
const from = eyeArg ? eyeArg.slice(6).split(',').map(Number) : null
const tag = args.find((a) => a.startsWith('--out='))?.slice(6)
const source = path.isAbsolute(file) ? file : path.join(here, file)
const out = tag ? path.join(here, tag) : source.replace(/\.3mf$/i, under ? '-under.png' : '.png')

const objects = readThreeMF(source)
const svg = render(objects, { under, from })
const page = path.join(here, '.preview.svg.html')
writeFileSync(page, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${svg}</body>`)

const browser = await chromium.launch({ channel: 'msedge' })
try {
  const tab = await browser.newPage({ viewport: { width: 1000, height: 820 }, deviceScaleFactor: 1.5 })
  await tab.goto('file:///' + page.replace(/\\/g, '/'), { waitUntil: 'load' })
  await tab.locator('svg').screenshot({ path: out })
} finally {
  await browser.close()
}
writeFileSync(page, '')
console.log(
  `${path.basename(out)} — ${objects.length} parts: ${objects.map((o) => `${o.name} ${o.colour}`).join(', ')}`,
)
