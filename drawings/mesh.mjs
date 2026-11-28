// Small triangle-mesh toolkit: enough primitives to build a printable part,
// an STL writer, and a check that what was built is actually closed.
//
// Shared by make-stl.mjs and make-case.mjs. Everything is in millimetres and
// every face is wound so its normal points out of the solid.
//
// Parts here are built from overlapping closed solids rather than one merged
// mesh — slicers union them when they slice. Pieces that meet are sunk into
// each other by LAP so they overlap rather than share a face exactly.

import { writeFileSync } from 'node:fs'

export const SEG = 64 // sides per circle
export const LAP = 0.2 // how far meeting pieces sink into each other

let tris = []
let xf = null // maps local coordinates into the part, for walls built on edge

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

export function tri(a, b, c) {
  if (xf) [a, b, c] = [xf(a), xf(b), xf(c)]
  const n = cross(sub(b, a), sub(c, a))
  const len = Math.hypot(n[0], n[1], n[2])
  if (!(len > 1e-9)) return // zero area: no surface, no direction
  tris.push({ n: [n[0] / len, n[1] / len, n[2] / len], v: [a, b, c] })
}

export const quad = (a, b, c, d) => {
  tri(a, b, c)
  tri(a, c, d)
}

/** Build inside a different frame — used for walls that stand on edge. */
export function inFrame(fn, build) {
  const was = xf
  xf = fn
  build()
  xf = was
}

/** Collect everything one function builds, and hand it back. */
export function build(fn) {
  const outer = tris
  tris = []
  fn()
  const made = tris
  tris = outer
  return made
}

/** Add triangles that were built earlier, optionally moved. */
export function place(triangles, [dx, dy, dz] = [0, 0, 0]) {
  for (const t of triangles) {
    tris.push({ n: t.n, v: t.v.map(([x, y, z]) => [x + dx, y + dy, z + dz]) })
  }
}

/** An axis-aligned block, faces pointing out. */
export function box(x0, y0, z0, x1, y1, z1) {
  quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1])
  quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0])
  quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1])
  quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1])
  quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1])
  quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1])
}

/**
 * A rectangle with its four corners cut off at 45°, wound counter-clockwise.
 * This is the case's outline: it is what turns a square corner into a bevel.
 */
export function octagon(x0, y0, x1, y1, c) {
  return [
    [x0 + c, y0], [x1 - c, y0],
    [x1, y0 + c], [x1, y1 - c],
    [x1 - c, y1], [x0 + c, y1],
    [x0, y1 - c], [x0, y0 + c],
  ]
}

const centroid = (pts) => [
  pts.reduce((s, p) => s + p[0], 0) / pts.length,
  pts.reduce((s, p) => s + p[1], 0) / pts.length,
]

/**
 * A closed solid between two convex loops of matching length, one above the
 * other. Give it the same loop twice for a straight prism; give it a smaller
 * loop below for a bevel running round the bottom edge.
 */
export function loftSolid(a, za, b, zb) {
  const n = a.length
  const ca = centroid(a)
  const cb = centroid(b)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    quad([...a[i], za], [...a[j], za], [...b[j], zb], [...b[i], zb]) // side
    tri([...ca, za], [...a[j], za], [...a[i], za]) // bottom, facing down
    tri([...cb, zb], [...b[i], zb], [...b[j], zb]) // top, facing up
  }
}

/** A straight-sided solid over one convex outline. */
export const prismZ = (pts, z0, z1) => loftSolid(pts, z0, pts, z1)

/**
 * One segment of a bevelled wall: the piece between an outer edge and the
 * inner edge facing it. A whole wall is a handful of these end to end, which
 * keeps every piece a simple closed solid even where the wall turns a corner.
 */
export function wallSegment(outA, outB, inB, inA, z0, z1) {
  prismZ([outA, outB, inB, inA], z0, z1)
}

const ringOf = (cx, cy, r) =>
  Array.from({ length: SEG }, (_, i) => {
    const t = (i / SEG) * Math.PI * 2
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)]
  })

/** A solid cylinder standing on the z axis. */
export function cylinderZ(cx, cy, r, z0, z1) {
  const ring = ringOf(cx, cy, r)
  for (let i = 0; i < SEG; i++) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[(i + 1) % SEG]
    quad([ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1])
    tri([cx, cy, z1], [ax, ay, z1], [bx, by, z1])
    tri([cx, cy, z0], [bx, by, z0], [ax, ay, z0])
  }
}

/** A cylinder lying along the x axis. */
export function cylinderX(cy, cz, r, x0, x1) {
  const ring = ringOf(cy, cz, r)
  for (let i = 0; i < SEG; i++) {
    const [ay, az] = ring[i]
    const [by, bz] = ring[(i + 1) % SEG]
    quad([x0, ay, az], [x0, by, bz], [x1, by, bz], [x1, ay, az])
    tri([x1, cy, cz], [x1, ay, az], [x1, by, bz])
    tri([x0, cy, cz], [x0, by, bz], [x0, ay, az])
  }
}

/** A tube standing on the z axis: a cylinder with a hole straight through. */
export function tubeZ(cx, cy, rOut, rIn, z0, z1) {
  const out = ringOf(cx, cy, rOut)
  const inn = ringOf(cx, cy, rIn)
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG
    quad([...out[i], z0], [...out[j], z0], [...out[j], z1], [...out[i], z1]) // outside
    quad([...inn[i], z0], [...inn[i], z1], [...inn[j], z1], [...inn[j], z0]) // bore
    quad([...out[i], z1], [...out[j], z1], [...inn[j], z1], [...inn[i], z1]) // top
    quad([...inn[i], z0], [...inn[j], z0], [...out[j], z0], [...out[i], z0]) // bottom
  }
}

/**
 * A rectangular plate with one round hole through it.
 *
 * Both flat faces are a ring between the hole and the outside edge. Each step
 * of the ring shares one angle measured from the hole's centre, so the two
 * rims stay in step; the rectangle's corner angles go into that list too, or
 * the ring would cut the corners off. The outside wall is built from the same
 * rim points — four corner-to-corner walls would leave the rim's other points
 * attached to nothing and the surface would not close.
 */
export function plateWithHole(x0, y0, x1, y1, z0, z1, hx, hy, hr) {
  const angles = Array.from({ length: SEG }, (_, i) => (i / SEG) * Math.PI * 2)
  for (const [cx, cy] of [[x1, y1], [x0, y1], [x0, y0], [x1, y0]]) {
    const a = Math.atan2(cy - hy, cx - hx)
    angles.push(a < 0 ? a + Math.PI * 2 : a)
  }
  const steps = [...new Set(angles.map((a) => a.toFixed(9)))].map(Number).sort((a, b) => a - b)

  const onEdge = (a) => {
    const dx = Math.cos(a)
    const dy = Math.sin(a)
    const ts = []
    if (Math.abs(dx) > 1e-12) ts.push(((dx > 0 ? x1 : x0) - hx) / dx)
    if (Math.abs(dy) > 1e-12) ts.push(((dy > 0 ? y1 : y0) - hy) / dy)
    const t = Math.min(...ts.filter((v) => v > 0))
    return [hx + t * dx, hy + t * dy]
  }
  const onHole = (a) => [hx + hr * Math.cos(a), hy + hr * Math.sin(a)]

  for (let i = 0; i < steps.length; i++) {
    const a = steps[i]
    const b = steps[(i + 1) % steps.length]
    const [ex, ey] = onEdge(a)
    const [fx, fy] = onEdge(b)
    const [gx, gy] = onHole(a)
    const [ix, iy] = onHole(b)
    quad([ex, ey, z1], [fx, fy, z1], [ix, iy, z1], [gx, gy, z1]) // top ring
    quad([gx, gy, z0], [ix, iy, z0], [fx, fy, z0], [ex, ey, z0]) // bottom ring
    quad([ex, ey, z0], [fx, fy, z0], [fx, fy, z1], [ex, ey, z1]) // outside wall
    quad([gx, gy, z0], [gx, gy, z1], [ix, iy, z1], [ix, iy, z0]) // the hole
  }
}

/**
 * A wall with one round hole through it, standing in the x–z or y–z plane.
 * Built flat, then stood up, so the plate code above does the work.
 */
export function wallWithHole({ axis, at, thickness, u0, u1, v0, v1, hu, hv, hr }) {
  const frame = axis === 'x' ? (p) => [at + p[2], p[0], p[1]] : (p) => [p[0], at + p[2], p[1]]
  const pad = Math.max(hr * 1.6, 6)
  const a = Math.max(u0, hu - pad)
  const b = Math.min(u1, hu + pad)
  inFrame(frame, () => {
    if (a > u0) box(u0, v0, 0, a + LAP, v1, thickness)
    if (b < u1) box(b - LAP, v0, 0, u1, v1, thickness)
    plateWithHole(a, v0, b, v1, 0, thickness, hu, hv, hr)
  })
}

/** A wall with a rectangular opening in it — a USB port, say. */
export function wallWithSlot({ axis, at, thickness, u0, u1, v0, v1, su0, su1, sv0, sv1 }) {
  const frame = axis === 'x' ? (p) => [at + p[2], p[0], p[1]] : (p) => [p[0], at + p[2], p[1]]
  inFrame(frame, () => {
    if (sv0 > v0) box(u0, v0, 0, u1, sv0 + LAP, thickness)
    if (sv1 < v1) box(u0, sv1 - LAP, 0, u1, v1, thickness)
    if (su0 > u0) box(u0, sv0, 0, su0 + LAP, sv1, thickness)
    if (su1 < u1) box(su1 - LAP, sv0, 0, u1, sv1, thickness)
  })
}

/** A rounded rectangle as a closed loop: k points along each corner arc. */
export function roundedRect(x0, y0, x1, y1, r, k = 5) {
  const corners = [
    [x1 - r, y0 + r, -Math.PI / 2, 0],
    [x1 - r, y1 - r, 0, Math.PI / 2],
    [x0 + r, y1 - r, Math.PI / 2, Math.PI],
    [x0 + r, y0 + r, Math.PI, Math.PI * 1.5],
  ]
  const pts = []
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i < k; i++) {
      const a = a0 + ((a1 - a0) * i) / (k - 1)
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  return pts
}

/** The inward-facing wall of a hole bored straight down through a solid. */
export function boreZ(cx, cy, r, z0, z1) {
  const ring = ringOf(cx, cy, r)
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG
    quad([...ring[i], z0], [...ring[i], z1], [...ring[j], z1], [...ring[j], z0])
  }
}

/**
 * A flat face over an existing boundary loop with one round hole in it.
 *
 * It takes the loop rather than inventing one, which matters: the face has to
 * share its outer edge with whatever built that loop, point for point. A cap
 * that works out its own boundary leaves a seam the width of a rounding error,
 * and the surface is no longer closed.
 *
 * Each boundary point is joined to the point on the hole at the same angle
 * from the hole's centre, so the ring tiles cleanly as long as the hole sits
 * inside the loop.
 */
export function holeRingFor(loop, hx, hy, hr) {
  return loop.map((p) => {
    const a = Math.atan2(p[1] - hy, p[0] - hx)
    return [hx + hr * Math.cos(a), hy + hr * Math.sin(a)]
  })
}

export function capLoopWithHole(loop, ring, z, up) {
  for (let i = 0; i < loop.length; i++) {
    const j = (i + 1) % loop.length
    if (up) quad([...loop[i], z], [...loop[j], z], [...ring[j], z], [...ring[i], z])
    else quad([...ring[i], z], [...ring[j], z], [...loop[j], z], [...loop[i], z])
  }
}

/** The inward wall of a bore, using a ring someone else already decided on. */
export function boreFromRing(ring, z0, z1) {
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length
    quad([...ring[i], z0], [...ring[i], z1], [...ring[j], z1], [...ring[j], z0])
  }
}

/** A closed solid through a stack of loops, each with the same point count. */
export function loftStack(sections, { caps = true } = {}) {
  for (let s = 0; s < sections.length - 1; s++) {
    const a = sections[s]
    const b = sections[s + 1]
    for (let i = 0; i < a.pts.length; i++) {
      const j = (i + 1) % a.pts.length
      quad([...a.pts[i], a.z], [...a.pts[j], a.z], [...b.pts[j], b.z], [...b.pts[i], b.z])
    }
  }
  if (!caps) return
  const first = sections[0]
  const last = sections[sections.length - 1]
  const mid = (pts) => [
    pts.reduce((s, p) => s + p[0], 0) / pts.length,
    pts.reduce((s, p) => s + p[1], 0) / pts.length,
  ]
  const [fx, fy] = mid(first.pts)
  const [lx, ly] = mid(last.pts)
  for (let i = 0; i < first.pts.length; i++) {
    const j = (i + 1) % first.pts.length
    tri([fx, fy, first.z], [...first.pts[j], first.z], [...first.pts[i], first.z])
    tri([lx, ly, last.z], [...last.pts[i], last.z], [...last.pts[j], last.z])
  }
}

/**
 * A box with every edge and corner rounded off, the shape three.js calls a
 * RoundedBoxGeometry: the set of points within `r` of a smaller inner box. At
 * height z the cross-section is that inner rectangle grown by sqrt(r² - dz²),
 * so the whole thing is a stack of rounded rectangles.
 */
export function roundedBox(x0, y0, z0, x1, y1, z1, r, { k = 5, steps = 5, bores = [] } = {}) {
  const ix0 = x0 + r
  const iy0 = y0 + r
  const ix1 = x1 - r
  const iy1 = y1 - r
  // A bored box needs finer loops — they double as the rim of the hole — and
  // it must not taper all the way to nothing at the ends: a loop of zero width
  // collapses its corners onto one another, and a hole cannot be hung off
  // points that are all the same point. Starting a hair off zero keeps every
  // loop distinct, at the cost of about half a thousandth of height.
  const fine = bores.length > 0
  const kk = fine ? Math.max(k, 16) : k
  const phi0 = fine ? 0.05 : 0
  const at = (rho, z) => ({ z, pts: roundedRect(ix0 - rho, iy0 - rho, ix1 + rho, iy1 + rho, rho, kk) })
  const phiAt = (i) => phi0 + ((Math.PI / 2 - phi0) * i) / (steps - 1)
  const sections = []
  for (let i = 0; i < steps; i++) {
    sections.push(at(r * Math.sin(phiAt(i)), z0 + r - r * Math.cos(phiAt(i))))
  }
  for (let i = steps - 1; i >= 0; i--) {
    sections.push(at(r * Math.sin(phiAt(i)), z1 - r + r * Math.cos(phiAt(i))))
  }
  if (!bores.length) return loftStack(sections)
  if (bores.length > 1) {
    throw new Error(
      'roundedBox takes one bore at most. Two holes in one face would need the face ' +
        'split between them, and the split would have to run through every loop of the ' +
        'loft as well or the surface opens along it.',
    )
  }

  // With a hole through it the two flat faces are rings rather than
  // rectangles, so the loft leaves them open and they are laid in against its
  // own end loops. The bore wall then joins one to the other.
  loftStack(sections, { caps: false })
  const [bore] = bores
  const bottom = sections[0]
  const top = sections[sections.length - 1]
  const ringLow = holeRingFor(bottom.pts, bore.x, bore.y, bore.r)
  const ringHigh = holeRingFor(top.pts, bore.x, bore.y, bore.r)
  capLoopWithHole(bottom.pts, ringLow, bottom.z, false)
  capLoopWithHole(top.pts, ringHigh, top.z, true)
  // The wall is lofted between those two rims rather than being a ring of its
  // own, so it meets each face on exactly the points that face was cut with.
  for (let i = 0; i < ringLow.length; i++) {
    const j = (i + 1) % ringLow.length
    quad(
      [...ringLow[i], bottom.z],
      [...ringHigh[i], top.z],
      [...ringHigh[j], top.z],
      [...ringLow[j], bottom.z],
    )
  }
}

/** A cylinder that may taper: radius r0 at the bottom, r1 at the top. */
export function coneZ(cx, cy, r0, r1, z0, z1) {
  loftSolid(ringOf(cx, cy, r0 || 1e-4), z0, ringOf(cx, cy, r1 || 1e-4), z1)
}

/** A tapering tube: a cone with a hole straight through it. */
export function coneTubeZ(cx, cy, rOut0, rOut1, rIn, z0, z1) {
  const a = ringOf(cx, cy, rOut0)
  const b = ringOf(cx, cy, rOut1)
  const inn = ringOf(cx, cy, rIn)
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG
    quad([...a[i], z0], [...a[j], z0], [...b[j], z1], [...b[i], z1]) // outside
    quad([...inn[i], z0], [...inn[i], z1], [...inn[j], z1], [...inn[j], z0]) // bore
    quad([...b[i], z1], [...b[j], z1], [...inn[j], z1], [...inn[i], z1]) // top
    quad([...inn[i], z0], [...inn[j], z0], [...a[j], z0], [...a[i], z0]) // bottom
  }
}

/** A ring lying flat, like a gasket or a guard lip. */
export function torusZ(cx, cy, R, tube, z, around = 48, through = 14) {
  // Indices wrap with a modulo rather than running one past the end: an angle
  // of 2π and an angle of 0 differ in the last bit, which would leave the seam
  // a hair open instead of closed.
  const at = (i, j) => {
    const a = ((i % around) / around) * Math.PI * 2
    const b = ((j % through) / through) * Math.PI * 2
    const rr = R + tube * Math.cos(b)
    return [cx + rr * Math.cos(a), cy + rr * Math.sin(a), z + tube * Math.sin(b)]
  }
  for (let i = 0; i < around; i++) {
    for (let j = 0; j < through; j++) {
      quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
    }
  }
}

/** A ball, or the top half of one when `half` is set. */
export function sphereAt(cx, cy, cz, r, { half = false, rows = 12, cols = 24, squash = 1 } = {}) {
  const top = half ? Math.PI / 2 : Math.PI
  const at = (i, j) => {
    const phi = (i / rows) * top
    const theta = ((j % cols) / cols) * Math.PI * 2 // wraps exactly, see torusZ
    return [
      cx + r * Math.sin(phi) * Math.cos(theta),
      cy + r * Math.sin(phi) * Math.sin(theta),
      cz + r * squash * Math.cos(phi),
    ]
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j))
  }
  if (half) {
    const rim = Array.from({ length: cols }, (_, j) => at(rows, j))
    for (let j = 0; j < cols; j++) {
      tri([cx, cy, cz], rim[(j + 1) % cols], rim[j])
    }
  }
}

export function writeStl(file, title, triangles) {
  const buf = Buffer.alloc(84 + triangles.length * 50)
  buf.write(`${title} - mm - ${new Date().toISOString().slice(0, 10)}`.slice(0, 79), 0, 80, 'ascii')
  buf.writeUInt32LE(triangles.length, 80)
  let at = 84
  for (const { n, v } of triangles) {
    for (const value of [...n, ...v[0], ...v[1], ...v[2]]) {
      buf.writeFloatLE(value, at)
      at += 4
    }
    buf.writeUInt16LE(0, at)
    at += 2
  }
  writeFileSync(file, buf)
  return buf.length
}

/**
 * Every edge of a closed surface belongs to two triangles, so a part built
 * from several closed solids uses each edge an even number of times. An edge
 * used an odd number of times is a hole in the surface — the thing that makes
 * a print fail. Four means two solids happen to share an edge exactly, which
 * slicers union without complaint.
 */
export function edgeCheck(triangles) {
  const seen = new Map()
  for (const t of triangles) {
    for (let i = 0; i < 3; i++) {
      const a = t.v[i].map((v) => v.toFixed(4)).join()
      const b = t.v[(i + 1) % 3].map((v) => v.toFixed(4)).join()
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      seen.set(key, (seen.get(key) || 0) + 1)
    }
  }
  const counts = [...seen.values()]
  return { open: counts.filter((n) => n % 2 === 1).length, shared: counts.filter((n) => n > 2).length }
}

/** The size of what was built, for printing in a report. */
export function extent(triangles) {
  const at = (i) => {
    const all = triangles.flatMap((t) => t.v.map((p) => p[i]))
    return [Math.min(...all), Math.max(...all)]
  }
  const [x, y, z] = [at(0), at(1), at(2)]
  return {
    size: [x[1] - x[0], y[1] - y[0], z[1] - z[0]],
    min: [x[0], y[0], z[0]],
    max: [x[1], y[1], z[1]],
  }
}

/** Write a part, check it, and report one line. Returns the open-edge count. */
export function emit(file, title, triangles) {
  const { open, shared } = edgeCheck(triangles)
  const { size } = extent(triangles)
  writeStl(file, title, triangles)
  const name = file.split(/[\\/]/).pop()
  console.log(
    `${name.padEnd(28)} ${String(triangles.length).padStart(5)} tris  ` +
      `${size.map((n) => n.toFixed(1)).join(' × ')} mm  ` +
      (open ? `${open} OPEN EDGES` : 'closed') +
      (shared ? `, ${shared} shared by >2` : ''),
  )
  return open
}
