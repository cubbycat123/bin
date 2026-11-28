// The sensor module, drawn rather than photographed: a three-quarter view of
// the unit that goes under the lid, and the six faces.
//
// Built once, at build time (vite.config.js), into index.html — so the
// drawings arrive with the page, need no JavaScript in the browser, and
// scale to any screen. Plain strings, no DOM, so it runs in Node.
//
// Everything is in millimetres of the real part, drawn to proportion. The
// shell's 121 × 67 × 42 mm is the enclosure's datasheet size; the probe,
// flanges and gland are drawn to look right, not to be machined from.
// Colours come from --sn-* in style.css.

const L = 121 // shell length
const W = 67 // shell width
const H = 42 // shell height
const COVER = 13 // how much of the cover shows on a long face
const FLANGE = { out: 9, w: 16, hole: 4.5 } // reach past the shell, tab width, bolt hole
const PROBE = { d: 28, out: 24, x: 40 } // diameter, how far it stands proud, axis from the left end
const GLAND = { d: 11, out: 7 } // where the antenna leaves

const rect = (x, y, w, h, fill, r = 0, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${extra}/>`

const poly = (points, fill, extra = '') =>
  `<polygon points="${points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}" fill="${fill}"${extra}/>`

const ellipse = (cx, cy, rx, ry, fill, extra = '') =>
  `<ellipse cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="${fill}"${extra}/>`

const circle = (cx, cy, r, fill, extra = '') =>
  `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r}" fill="${fill}"${extra}/>`

const line = (x1, y1, x2, y2, cls = 'sn-ink') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`

/** Paper tooth, so the fills don't read as flat vector. */
const grain = (w, h) => `<rect x="0" y="0" width="${w}" height="${h}" filter="url(#sn-grain)"/>`

/** The soft ground shadow each view sits on. */
const shadow = (cx, cy, rx, ry) => ellipse(cx, cy, rx, ry, 'var(--sn-shadow)', ' filter="url(#sn-soft)"')

/** The probe seen side-on: a shaded cylinder with the steel transducer at the end. */
function probeSide(cx, top, len) {
  const x = cx - PROBE.d / 2
  return (
    rect(x, top, PROBE.d, len, 'url(#sn-cyl)', 2.4) +
    rect(x, top, PROBE.d, len, 'url(#sn-streak)', 2.4) +
    rect(x + 1.6, top + len - 7, PROBE.d - 3.2, 5.4, 'url(#sn-lens)', 1.8) +
    rect(x, top, PROBE.d, len, 'none', 2.4, ' class="sn-ink"') +
    `<path class="sn-rim" d="M${x + 4} ${top + 3} v${len - 10}"/>`
  )
}

/**
 * The gradients, textures and filters every drawing refers to. Emitted once
 * per page: SVG url(#id) references resolve document-wide.
 */
export function sensorDefs() {
  return `<svg class="sn-defs" aria-hidden="true" focusable="false"><defs>
  <linearGradient id="sn-lit" x1="0" y1="0" x2=".3" y2="1">
    <stop offset="0" stop-color="var(--sn-hi)"/><stop offset="1" stop-color="var(--sn-mid)"/></linearGradient>
  <linearGradient id="sn-mid-g" x1="0" y1="0" x2=".2" y2="1">
    <stop offset="0" stop-color="var(--sn-mid)"/><stop offset="1" stop-color="var(--sn-lo)"/></linearGradient>
  <linearGradient id="sn-dark" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="var(--sn-lo)"/><stop offset="1" stop-color="var(--sn-deep)"/></linearGradient>
  <linearGradient id="sn-face" x1="0" y1="0" x2=".15" y2="1">
    <stop offset="0" stop-color="var(--sn-hi)"/><stop offset=".42" stop-color="var(--sn-mid)"/>
    <stop offset="1" stop-color="var(--sn-lo)"/></linearGradient>
  <linearGradient id="sn-plate" x1="0" y1="0" x2=".25" y2="1">
    <stop offset="0" stop-color="var(--sn-plate-hi)"/><stop offset="1" stop-color="var(--sn-plate-lo)"/></linearGradient>
  <linearGradient id="sn-cyl" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="var(--sn-probe-lo)"/><stop offset=".28" stop-color="var(--sn-probe-hi)"/>
    <stop offset=".58" stop-color="var(--sn-probe-mid)"/><stop offset="1" stop-color="var(--sn-probe-lo)"/></linearGradient>
  <radialGradient id="sn-lens" cx=".36" cy=".3" r=".82">
    <stop offset="0" stop-color="var(--sn-lens-hi)"/><stop offset="1" stop-color="var(--sn-lens-lo)"/></radialGradient>
  <pattern id="sn-streak" width="7" height="7" patternTransform="rotate(38)" patternUnits="userSpaceOnUse">
    <rect width="2.2" height="7" fill="#ffffff" opacity=".07"/></pattern>
  <filter id="sn-rough" x="-12%" y="-12%" width="124%" height="124%">
    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="7" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="1.5" xChannelSelector="R" yChannelSelector="G"/></filter>
  <filter id="sn-rough-2" x="-12%" y="-12%" width="124%" height="124%">
    <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="3" seed="23" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" xChannelSelector="R" yChannelSelector="G"/></filter>
  <filter id="sn-soft" x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur stdDeviation="2.6"/></filter>
  <filter id="sn-grain" x="0" y="0" width="100%" height="100%">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3"/>
    <feColorMatrix type="matrix" values="0 0 0 0 .18  0 0 0 0 .2  0 0 0 0 .17  0 0 0 .07 0"/></filter>
</defs></svg>`
}

/**
 * Three-quarter from below, the angle the bin sees it from: the cover, the
 * near long face and the right end, with the probe standing proud.
 */
function heroDrawing() {
  const K = 0.866
  const OX = 80
  const OY = 150
  const P = (x, y, z) => [(x - z) * K + OX, -(x + z) * 0.5 - y + OY]
  const edge = (points, cls = 'sn-ink') =>
    `<path class="${cls}" d="M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(' L')} Z"/>`

  // A solid block: its underside, its near face (z max) and its right end (x max).
  const block = (bx, bz, w, d, yBottom, h, top, near, side) => {
    const B1 = P(bx, yBottom, bz)
    const B2 = P(bx + w, yBottom, bz)
    const B3 = P(bx + w, yBottom, bz + d)
    const B4 = P(bx, yBottom, bz + d)
    const T2 = P(bx + w, yBottom + h, bz)
    const T3 = P(bx + w, yBottom + h, bz + d)
    const T4 = P(bx, yBottom + h, bz + d)
    return (
      poly([B4, B3, T3, T4], near || 'url(#sn-lit)') +
      edge([B4, B3, T3, T4]) +
      poly([B2, B3, T3, T2], side || 'url(#sn-dark)') +
      edge([B2, B3, T3, T2]) +
      poly([B1, B2, B3, B4], top || 'url(#sn-face)') +
      edge([B1, B2, B3, B4])
    )
  }

  let s = grain(200, 172)
  s += shadow(104, 160, 70, 7)

  // The two far flange tabs go down first: they only peek past the top edge.
  const tab = (bx, bz, near) => block(bx, bz, FLANGE.w, FLANGE.out, H - 2.5, 2.5, 'url(#sn-plate)', near, 'var(--sn-plate-lo)')
  s += tab(22, -FLANGE.out, 'var(--sn-plate-lo)')
  s += tab(L - 22 - FLANGE.w, -FLANGE.out, 'var(--sn-plate-lo)')

  s += block(0, 0, L, W, 0, H)
  const cover = [P(0, 0, 0), P(L, 0, 0), P(L, 0, W), P(0, 0, W)]
  s += poly(cover, 'url(#sn-streak)')

  // The recessed panel on the cover, then the near flange tabs over it.
  const panel = [P(5, 0, 5), P(L - 5, 0, 5), P(L - 5, 0, W - 5), P(5, 0, W - 5)]
  s += poly(panel, 'var(--sn-deep)', ' opacity=".2"') + edge(panel, 'sn-ink-soft')
  s += tab(22, W, 'url(#sn-plate)')
  s += tab(L - 22 - FLANGE.w, W, 'url(#sn-plate)')

  for (const [x, z] of [[9, 9], [L - 9, 9], [9, W - 9], [L - 9, W - 9]]) {
    const [cx, cy] = P(x, 0, z)
    s += ellipse(cx, cy, 2.9, 1.7, 'var(--sn-deep)', ' opacity=".5"')
    s += ellipse(cx - 0.4, cy - 0.5, 2.1, 1.2, 'url(#sn-plate)')
  }

  // Gasket ring and probe. A circle lying on the cover projects to an ellipse
  // 1.2247 × r wide and 0.7071 × r tall.
  const [px, py] = P(PROBE.x, 0, W / 2)
  s += ellipse(px, py + 2, 15.5 * 1.2247, 15.5 * 0.7071, 'var(--sn-gasket)')
  s += `<ellipse cx="${px.toFixed(2)}" cy="${(py + 2).toFixed(2)}" rx="${(15.5 * 1.2247).toFixed(2)}" ry="${(15.5 * 0.7071).toFixed(2)}" class="sn-ink"/>`
  const rx = 14 * 1.2247
  const ry = 14 * 0.7071
  const foot = py + PROBE.out
  const barrel = `M${(px - rx).toFixed(2)} ${py.toFixed(2)} L${(px - rx).toFixed(2)} ${foot.toFixed(2)} A${rx.toFixed(2)} ${ry.toFixed(2)} 0 0 0 ${(px + rx).toFixed(2)} ${foot.toFixed(2)} L${(px + rx).toFixed(2)} ${py.toFixed(2)}`
  s += `<path d="${barrel} Z" fill="url(#sn-cyl)"/><path class="sn-ink" d="${barrel}"/>`
  s += ellipse(px, foot, rx, ry, 'url(#sn-lens)')
  s += `<ellipse cx="${px.toFixed(2)}" cy="${foot.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" class="sn-ink"/>`
  s += ellipse(px, foot, rx * 0.6, ry * 0.6, 'var(--sn-lens-lo)', ' opacity=".45"')
  s += ellipse(px - rx * 0.3, foot - ry * 0.3, rx * 0.2, ry * 0.2, '#ffffff', ' opacity=".4"')

  // Gland and whip antenna off the right end.
  const [gx, gy] = P(L, H - 16, W / 2)
  const [wx, wy] = P(L + GLAND.out, H - 16, W / 2)
  s += `<path d="M${gx.toFixed(2)} ${gy.toFixed(2)} L${wx.toFixed(2)} ${wy.toFixed(2)}" stroke="var(--sn-probe-mid)" stroke-width="4" stroke-linecap="round" fill="none"/>`
  s += `<path class="sn-ink" d="M${wx.toFixed(2)} ${wy.toFixed(2)} q 16 -3 20 -24" stroke-width="1.4"/>`

  // Rim light along the two edges that face the lid.
  const rim = [P(0, H, W), P(L, H, W), P(L, H, 0)]
  s += `<path class="sn-rim" d="M${rim.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(' L')}" stroke-width="1"/>`

  return `<g filter="url(#sn-rough)">${s}</g>`
}

// The six faces share one sheet and one scale, so they read as a set.
const SHEET = { w: 160, h: 104 }
const EDGE_TOP = 16 // where a shell stood on end starts
const PLAN_TOP = 18.5 // where a shell seen flat-on starts

/** Front and back: the long faces, probe pointing down. */
function longFace(mirror) {
  const x0 = (SHEET.w - L) / 2
  const y0 = EDGE_TOP
  const yb = y0 + H
  let s = grain(SHEET.w, SHEET.h)
  s += shadow(SHEET.w / 2, 90, 54, 4.5)
  s += rect(x0 - FLANGE.out, y0, FLANGE.out, FLANGE.hole, 'url(#sn-plate)', 1)
  s += rect(x0 + L, y0, FLANGE.out, FLANGE.hole, 'url(#sn-plate)', 1)
  s += rect(x0, y0, L, H, 'url(#sn-face)', 2.6)
  s += rect(x0, y0, L, H, 'url(#sn-streak)', 2.6)
  s += rect(x0, yb - COVER, L, COVER, 'var(--sn-deep)', 0, ' opacity=".16"')
  s += line(x0, yb - COVER, x0 + L, yb - COVER, 'sn-ink-soft')
  s += `<path class="sn-rim" d="M${x0 + 3} ${y0 + 1.6} h${L - 6}"/>`
  s += rect(x0, y0, L, H, 'none', 2.6, ' class="sn-ink"')

  const gy = y0 + 12
  const gx = mirror ? x0 - GLAND.out : x0 + L
  s += rect(gx, gy, GLAND.out, GLAND.d, 'url(#sn-cyl)', 1.6)
  s += rect(gx, gy, GLAND.out, GLAND.d, 'none', 1.6, ' class="sn-ink"')

  const px = x0 + (mirror ? L - PROBE.x : PROBE.x)
  s += rect(px - 15.5, yb - 1.5, 31, 3.4, 'var(--sn-gasket)', 1.2)
  s += rect(px - 15.5, yb - 1.5, 31, 3.4, 'none', 1.2, ' class="sn-ink"')
  s += probeSide(px, yb + 1.2, PROBE.out)

  if (mirror) {
    // The back carries the label that's scanned when a bin is registered.
    s += rect(x0 + 48, y0 + 13, 56, 16, 'var(--sn-deep)', 2, ' opacity=".22"')
    s += rect(x0 + 48, y0 + 13, 56, 16, 'none', 2, ' class="sn-ink-soft"')
    s += `<text x="${x0 + 52}" y="${y0 + 20.5}" class="sn-etch">Binlet</text>`
    s += `<text x="${x0 + 52}" y="${y0 + 26.5}" class="sn-etch sn-etch-dim">BL-SM-01</text>`
  }
  return `<g filter="url(#sn-rough)">${s}</g>`
}

/** Left and right: the short faces. The right one carries the antenna gland. */
function shortFace(isRight) {
  const x0 = (SHEET.w - W) / 2
  const y0 = EDGE_TOP
  const yb = y0 + H
  const cx = x0 + W / 2
  let s = grain(SHEET.w, SHEET.h)
  s += shadow(SHEET.w / 2, 90, 38, 4.5)
  s += rect(x0 - FLANGE.out, y0, FLANGE.out, FLANGE.hole, 'url(#sn-plate)', 1)
  s += rect(x0 + W, y0, FLANGE.out, FLANGE.hole, 'url(#sn-plate)', 1)
  s += rect(x0, y0, W, H, isRight ? 'url(#sn-mid-g)' : 'url(#sn-face)', 2.6)
  s += rect(x0, y0, W, H, 'url(#sn-streak)', 2.6)
  s += rect(x0, yb - COVER, W, COVER, 'var(--sn-deep)', 0, ' opacity=".16"')
  s += line(x0, yb - COVER, x0 + W, yb - COVER, 'sn-ink-soft')
  s += `<path class="sn-rim" d="M${x0 + 3} ${y0 + 1.6} h${W - 6}"/>`
  s += rect(x0, y0, W, H, 'none', 2.6, ' class="sn-ink"')

  if (isRight) {
    const gy = y0 + 17
    s += circle(cx, gy, GLAND.d / 2 + 1.4, 'url(#sn-plate)')
    s += circle(cx, gy, GLAND.d / 2 + 1.4, 'none', ' class="sn-ink"')
    s += circle(cx, gy, GLAND.d / 2 - 1.6, 'var(--sn-probe-lo)')
    s += `<path class="sn-ink" d="M${cx} ${gy} q 18 -5 22 -14" stroke-width="1.4"/>`
  }
  s += rect(cx - 15.5, yb - 1.5, 31, 3.4, 'var(--sn-gasket)', 1.2)
  s += probeSide(cx, yb + 1.2, PROBE.out)
  return `<g filter="url(#sn-rough-2)">${s}</g>`
}

/** Top: the base plate, the face that meets the lid. */
function topFace() {
  const x0 = (SHEET.w - L) / 2
  const y0 = PLAN_TOP
  const yb = y0 + W
  const tabs = [
    [x0 + 22, y0 - FLANGE.out],
    [x0 + L - 22 - FLANGE.w, y0 - FLANGE.out],
    [x0 + 22, yb],
    [x0 + L - 22 - FLANGE.w, yb],
  ]
  let s = grain(SHEET.w, SHEET.h)
  s += shadow(SHEET.w / 2, 99, 54, 3.5)
  for (const [tx, ty] of tabs) {
    s += rect(tx, ty, FLANGE.w, FLANGE.out, 'url(#sn-plate)', 1.4)
    s += rect(tx, ty, FLANGE.w, FLANGE.out, 'none', 1.4, ' class="sn-ink"')
  }
  s += rect(x0, y0, L, W, 'url(#sn-plate)', 3)
  s += rect(x0, y0, L, W, 'url(#sn-streak)', 3)
  s += rect(x0 + 4, y0 + 4, L - 8, W - 8, 'none', 2, ' class="sn-ink-soft"')
  s += rect(x0, y0, L, W, 'none', 3, ' class="sn-ink"')
  for (const [tx, ty] of tabs) {
    const hx = tx + FLANGE.w / 2
    const hy = ty + FLANGE.out / 2
    s += circle(hx, hy, FLANGE.hole / 2, 'var(--sn-deep)', ' opacity=".55"')
    s += circle(hx, hy, FLANGE.hole / 2, 'none', ' class="sn-ink"')
  }
  // The probe boss, hidden on the far side of the plate.
  s += circle(x0 + PROBE.x, y0 + W / 2, PROBE.d / 2, 'none', ' class="sn-ink-soft" stroke-dasharray="3 2.4"')
  return `<g filter="url(#sn-rough)">${s}</g>`
}

/** Bottom: the cover, the face that looks down at the rubbish. */
function bottomFace() {
  const x0 = (SHEET.w - L) / 2
  const y0 = PLAN_TOP
  const yb = y0 + W
  const cy = y0 + W / 2
  const px = x0 + PROBE.x
  let s = grain(SHEET.w, SHEET.h)
  s += shadow(SHEET.w / 2, 95, 54, 3.5)
  s += rect(x0, y0, L, W, 'url(#sn-face)', 3)
  s += rect(x0, y0, L, W, 'url(#sn-streak)', 3)
  s += rect(x0 + 3.5, y0 + 3.5, L - 7, W - 7, 'var(--sn-deep)', 2, ' opacity=".18"')
  s += rect(x0 + 3.5, y0 + 3.5, L - 7, W - 7, 'none', 2, ' class="sn-ink-soft"')
  s += rect(x0, y0, L, W, 'none', 3, ' class="sn-ink"')
  for (const [sx, sy] of [[x0 + 9, y0 + 9], [x0 + L - 9, y0 + 9], [x0 + 9, yb - 9], [x0 + L - 9, yb - 9]]) {
    s += circle(sx, sy, 2.3, 'url(#sn-plate)')
    s += circle(sx, sy, 2.3, 'none', ' class="sn-ink"')
    s += `<path class="sn-ink-soft" d="M${sx - 1.3} ${sy} h2.6 M${sx} ${sy - 1.3} v2.6"/>`
  }
  s += circle(px, cy, PROBE.d / 2 + 2, 'var(--sn-gasket)')
  s += circle(px, cy, PROBE.d / 2 + 2, 'none', ' class="sn-ink"')
  s += circle(px, cy, PROBE.d / 2, 'url(#sn-lens)')
  s += circle(px, cy, PROBE.d / 2, 'none', ' class="sn-ink"')
  s += circle(px, cy, PROBE.d / 2 - 4, 'none', ' class="sn-ink-soft"')
  s += circle(px, cy, 4.5, 'var(--sn-probe-lo)', ' opacity=".75"')
  s += circle(px - 4, cy - 4, 3, '#ffffff', ' opacity=".3"')
  s += circle(x0 + L - 11, y0 + 16, GLAND.d / 2, 'none', ' class="sn-ink-soft" stroke-dasharray="3 2.4"')
  return `<g filter="url(#sn-rough-2)">${s}</g>`
}

const FACES = [
  { name: 'Front', note: 'long face', draw: () => longFace(false) },
  { name: 'Back', note: 'the label', draw: () => longFace(true) },
  { name: 'Left', note: 'short face', draw: () => shortFace(false) },
  { name: 'Right', note: 'antenna gland', draw: () => shortFace(true) },
  { name: 'Top', note: 'against the lid', draw: topFace },
  { name: 'Bottom', note: 'faces the rubbish', draw: bottomFace },
]

/** The sizes the drawings are built from, in mm, for anything that labels them. */
export const SENSOR = { L, W, H, COVER, FLANGE, PROBE, GLAND, SHEET }

/** Each face on its own: name, what it shows, and the drawing. */
export function sensorFaces() {
  return FACES.map(({ name, note, draw }) => ({
    name,
    note,
    viewBox: `0 0 ${SHEET.w} ${SHEET.h}`,
    svg: draw(),
  }))
}

/** The big three-quarter view, with the shared definitions ahead of it. */
export function sensorHeroHtml() {
  return `${sensorDefs()}<svg class="sn-hero" viewBox="0 0 200 172" role="img" aria-label="The Binlet sensor module seen from below at an angle: a shallow green box with four bolt flanges, a round grey ultrasonic probe standing proud of its underside, and a whip antenna leaving one end.">${heroDrawing()}</svg>`
}

/** The six faces, each in its own list item. */
export function sensorFacesHtml() {
  return sensorFaces()
    .map(
      (face) =>
        `<li class="sensor-face"><svg viewBox="${face.viewBox}" role="img" aria-label="${face.name} view of the sensor module">${face.svg}</svg><p><b>${face.name}</b> ${face.note}</p></li>`,
    )
    .join('')
}
