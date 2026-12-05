// Draws a 3MF as a coloured picture with inked edges, so a part can be looked
// at without opening a slicer.
//
//   node drawings/preview.mjs bl100-assembly.3mf
//   node drawings/preview.mjs bl100-case.3mf --under
//   node drawings/preview.mjs bl100-pod.3mf --eye=16,-20,8.4 --out=shot.png
//   node drawings/preview.mjs bl100-pod.3mf --html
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

// ---- a viewer you can open by double-clicking ------------------------------

/**
 * One HTML file holding the model and a small renderer. No internet, no
 * slicer, no library: drag to turn it, scroll to zoom. Edges are drawn with
 * each face as it is painted, so nothing shows through; while you are dragging
 * they are skipped to keep it smooth, and come back when you let go.
 */
function viewerHtml(objects, title) {
  const data = objects.map((o) => {
    const ghost = /not printed/i.test(o.name)
    const verts = o.vertices.flat().map((n) => +n.toFixed(3))
    const tris = o.faces.flat()
    let edges = []
    if (ghost) {
      // Feature edges only, worked out once: the creases that give the part
      // its shape, which do not change as the model turns.
      const byEdge = new Map()
      o.faces.forEach((f, i) => {
        for (let k = 0; k < 3; k++) {
          const a = f[k]
          const b = f[(k + 1) % 3]
          const key = a < b ? `${a},${b}` : `${b},${a}`
          const got = byEdge.get(key)
          if (got) got.push(i)
          else byEdge.set(key, [i])
        }
      })
      const nrm = o.faces.map(([a, b, c]) =>
        unit(cross(sub(o.vertices[b], o.vertices[a]), sub(o.vertices[c], o.vertices[a]))),
      )
      for (const [key, fs] of byEdge) {
        if (fs.length !== 2 || dot(nrm[fs[0]], nrm[fs[1]]) < CREASE) edges.push(...key.split(',').map(Number))
      }
    }
    return { name: o.name.replace(' (not printed)', ''), colour: o.colour, ghost, verts, tris, edges }
  })

  const legend = data
    .map(
      (p) =>
        `<li><i style="background:${p.colour}${p.ghost ? ';opacity:.35' : ''}"></i>${p.name}` +
        `${p.ghost ? ' <em>fitted, not printed</em>' : ''}</li>`,
    )
    .join('')

  return `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  html,body{height:100%;margin:0;background:#f4f5f2;color:#22312a;
    font:14px/1.5 'Segoe UI',system-ui,-apple-system,sans-serif}
  canvas{display:block;width:100%;height:100%;cursor:grab;touch-action:none}
  canvas.drag{cursor:grabbing}
  .panel{position:fixed;top:16px;left:16px;background:rgba(255,255,255,.92);
    border:1px solid #e0e4dc;border-radius:12px;padding:14px 16px;max-width:280px;
    box-shadow:0 10px 30px -22px rgba(0,0,0,.6)}
  h1{margin:0 0 2px;font-size:16px;letter-spacing:-.01em}
  .sub{margin:0 0 10px;color:#6b766e;font-size:12.5px}
  ul{list-style:none;margin:0;padding:0;font-size:12.5px}
  li{display:flex;align-items:center;gap:8px;padding:2px 0}
  li i{width:12px;height:12px;border-radius:3px;border:1px solid rgba(0,0,0,.18);flex:none}
  li em{color:#6b766e;font-style:normal;font-size:11.5px}
  label{display:flex;align-items:center;gap:7px;margin-top:10px;font-size:12.5px;
    border-top:1px solid #e0e4dc;padding-top:10px;cursor:pointer}
  .hint{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);
    background:rgba(255,255,255,.9);border:1px solid #e0e4dc;border-radius:999px;
    padding:7px 16px;font-size:12.5px;color:#6b766e}
</style>
<canvas id="v"></canvas>
<div class="panel">
  <h1>${title}</h1>
  <p class="sub">Solid is printed. Dotted is fitted afterwards.</p>
  <ul>${legend}</ul>
  <label><input type="checkbox" id="fitted" checked> Show the fitted parts</label>
</div>
<div class="hint">Drag to turn &middot; scroll to zoom &middot; double-click to reset</div>
<script>
const PARTS = ${JSON.stringify(data)};
const cv = document.getElementById('v'), cx = cv.getContext('2d');
let az = -0.9, el = 0.42, zoom = 0, dragging = false, moved = false, showFitted = true;

const bounds = () => {
  let lo = [1e9,1e9,1e9], hi = [-1e9,-1e9,-1e9];
  for (const p of PARTS) for (let i=0;i<p.verts.length;i+=3)
    for (let k=0;k<3;k++){ const v=p.verts[i+k]; if(v<lo[k])lo[k]=v; if(v>hi[k])hi[k]=v; }
  return {lo,hi};
};
const B = bounds();
const mid = [0,1,2].map(k=>(B.lo[k]+B.hi[k])/2);
const reach = Math.max(...[0,1,2].map(k=>B.hi[k]-B.lo[k]));

function frame(withEdges) {
  const w = cv.width = cv.clientWidth * devicePixelRatio;
  const h = cv.height = cv.clientHeight * devicePixelRatio;
  cx.setTransform(1,0,0,1,0,0); cx.clearRect(0,0,w,h);
  const eye = [Math.cos(el)*Math.cos(az), Math.cos(el)*Math.sin(az), Math.sin(el)];
  const r0 = [-Math.sin(az), Math.cos(az), 0];
  // screen up = eye x right. The other way round turns the model upside down.
  const up = [ eye[1]*r0[2]-eye[2]*r0[1], eye[2]*r0[0]-eye[0]*r0[2], eye[0]*r0[1]-eye[1]*r0[0] ];
  const L = (()=>{ const l=[-0.4,-0.6,0.85], n=Math.hypot(...l); return l.map(v=>v/n); })();
  const s = (Math.min(w,h) / (reach*1.5)) * Math.pow(1.12, zoom);
  const px = (p) => [ w/2 + ((p[0]-mid[0])*r0[0]+(p[1]-mid[1])*r0[1]+(p[2]-mid[2])*r0[2])*s,
                      h/2 - ((p[0]-mid[0])*up[0]+(p[1]-mid[1])*up[1]+(p[2]-mid[2])*up[2])*s ];
  const dp = (p) => (p[0]-mid[0])*eye[0]+(p[1]-mid[1])*eye[1]+(p[2]-mid[2])*eye[2];

  const list = [];
  for (const part of PARTS) {
    if (part.ghost) continue;
    const V = part.verts, T = part.tris;
    for (let t=0;t<T.length;t+=3) {
      const a=[V[T[t]*3],V[T[t]*3+1],V[T[t]*3+2]];
      const b=[V[T[t+1]*3],V[T[t+1]*3+1],V[T[t+1]*3+2]];
      const c=[V[T[t+2]*3],V[T[t+2]*3+1],V[T[t+2]*3+2]];
      const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]], v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
      let n=[u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
      const len=Math.hypot(...n)||1; n=[n[0]/len,n[1]/len,n[2]/len];
      if (n[0]*eye[0]+n[1]*eye[1]+n[2]*eye[2] <= 0) continue;
      const lam = Math.max(0, n[0]*L[0]+n[1]*L[1]+n[2]*L[2]);
      list.push({a,b,c, d:(dp(a)+dp(b)+dp(c))/3, k:0.55+0.58*lam, col:part.colour});
    }
  }
  list.sort((p,q)=>p.d-q.d);
  for (const f of list) {
    const A=px(f.a), Bp=px(f.b), Cp=px(f.c);
    const n=parseInt(f.col.slice(1),16);
    const m=(c)=>Math.min(255,Math.round(c*f.k));
    cx.fillStyle='rgb('+m(n>>16)+','+m((n>>8)&255)+','+m(n&255)+')';
    cx.beginPath(); cx.moveTo(A[0],A[1]); cx.lineTo(Bp[0],Bp[1]); cx.lineTo(Cp[0],Cp[1]); cx.closePath();
    cx.fill();
    if (withEdges) { cx.strokeStyle=cx.fillStyle; cx.lineWidth=1; cx.stroke(); }
  }
  if (showFitted) {
    cx.strokeStyle='rgba(16,27,20,.62)';
    cx.lineWidth=1.2*devicePixelRatio; cx.setLineDash([4*devicePixelRatio,4*devicePixelRatio]);
    cx.beginPath();
    for (const part of PARTS) {
      if (!part.ghost) continue;
      const V=part.verts, E=part.edges;
      for (let i=0;i<E.length;i+=2) {
        const A=px([V[E[i]*3],V[E[i]*3+1],V[E[i]*3+2]]);
        const Bp=px([V[E[i+1]*3],V[E[i+1]*3+1],V[E[i+1]*3+2]]);
        cx.moveTo(A[0],A[1]); cx.lineTo(Bp[0],Bp[1]);
      }
    }
    cx.stroke(); cx.setLineDash([]);
  }
}

let lastX=0,lastY=0;
cv.addEventListener('pointerdown', e=>{dragging=true;moved=false;lastX=e.clientX;lastY=e.clientY;
  cv.classList.add('drag');cv.setPointerCapture(e.pointerId);});
cv.addEventListener('pointermove', e=>{
  if(!dragging)return; moved=true;
  az -= (e.clientX-lastX)*0.01; el += (e.clientY-lastY)*0.01;
  el = Math.max(-1.45, Math.min(1.45, el));
  lastX=e.clientX; lastY=e.clientY; frame(false);
});
const stop = ()=>{ if(!dragging)return; dragging=false; cv.classList.remove('drag'); frame(true); };
cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
cv.addEventListener('wheel', e=>{ e.preventDefault(); zoom += e.deltaY>0?-1:1; frame(true); }, {passive:false});
cv.addEventListener('dblclick', ()=>{ az=-0.9; el=0.42; zoom=0; frame(true); });
document.getElementById('fitted').addEventListener('change', e=>{ showFitted=e.target.checked; frame(true); });
addEventListener('resize', ()=>frame(true));
frame(true);
</script>
`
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

// --html writes a viewer you can open by double-clicking, instead of a picture
if (args.includes('--html')) {
  const file = source.replace(/\.3mf$/i, '-viewer.html')
  const name = path.basename(source).replace(/\.3mf$/i, '').replace(/^bl100-/, 'Binlet BL-100 ')
  writeFileSync(file, viewerHtml(objects, name))
  console.log(`${path.basename(file)} — open it in any browser, drag to turn it`)
  process.exit(0)
}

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
