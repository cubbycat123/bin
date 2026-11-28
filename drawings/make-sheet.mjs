// Builds a printable sheet of the sensor module: sensor-sheet.html, and the
// same thing as sensor-sheet.pdf, on Letter paper.
//
//   node drawings/make-sheet.mjs
//
// The drawings come from ad-website/src/sensor.js — the same code the website
// uses — recoloured for paper (line art on white instead of shaded greens) and
// with the paper-texture filters taken out so the lines print crisp.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { SENSOR, sensorFaces, sensorHeroHtml } from '../ad-website/src/sensor.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const { L, W, H, FLANGE, PROBE, GLAND } = SENSOR

const TITLE = 'Binlet fill-level sensor'
const PART = 'BL-SM-01'
const REV = 'A'
const DATE = new Date().toISOString().slice(0, 10)

/** Screen texture is wasted ink on paper: drop the grain and the wobble. */
const forPrint = (svg) =>
  svg
    .replace(/<rect x="0" y="0" width="[\d.]+" height="[\d.]+" filter="url\(#sn-grain\)"\/>/g, '')
    .replace(/ filter="url\(#sn-rough(-2)?\)"/g, '')

// What each view is worth measuring on. Everything here is derived from the
// same constants the drawings are built from, so the two can't drift apart.
const BOLT_PITCH_LONG = L - 44 - FLANGE.w // 61 mm between the flange holes
const BOLT_PITCH_ACROSS = W + FLANGE.out // 76 mm across
const SIZES = {
  Front: [`${L} × ${H} mm`, `${L + FLANGE.out * 2} mm over the flanges`],
  Back: [`${L} × ${H} mm`, 'label panel, scanned at install'],
  Left: [`${W} × ${H} mm`, `probe Ø${PROBE.d} standing ${PROBE.out} proud`],
  Right: [`${W} × ${H} mm`, `antenna gland Ø${GLAND.d}`],
  Top: [`${L} × ${W} mm`, `4 × Ø${FLANGE.hole} on ${BOLT_PITCH_LONG} × ${BOLT_PITCH_ACROSS} centres`],
  Bottom: [`${L} × ${W} mm`, `probe axis ${PROBE.x} mm from the left end`],
}

const SPECS = [
  ['Shell', `Hammond 1591XXCSFLBK — polycarbonate, flanged, gasketed cover. ${L} × ${W} × ${H} mm.`],
  ['Sealing', 'IP54 (dust protected, splash resistant). Indoor bins; not rated for driving rain.'],
  ['Measurement', 'Ultrasonic time of flight, 3 cm to 4.5 m. Probe sealed to IP67.'],
  ['Radio', 'LoRaWAN. One uplink every 30 minutes: fill %, battery %, frame counter.'],
  ['Power', 'One 3.6 V lithium thionyl chloride D cell, 19 Ah, replaceable without unbolting.'],
  ['Mounting', `Four M4 bolts through the flanges into the underside of the lid, on ${BOLT_PITCH_LONG} × ${BOLT_PITCH_ACROSS} mm centres.`],
  ['Fill reading', 'fill % = (D − d) ÷ D, where D is the empty depth measured once at install and d is what the probe reads. Watch at 50%, full at 85%.'],
]

const PARTS = [
  ['Ultrasonic probe', 'DFRobot A02YYUW (SEN0311)', 'DigiKey 11202577', '$17.88', '—'],
  ['Radio + MCU', 'RAKwireless RAK3172-8-SM-NI', 'DigiKey 17138049', '$10.27', '$7.80'],
  ['Battery', 'Tadiran TL-5930/S, D cell 3.6 V 19 Ah', 'DigiKey 512523', '$25.11', '$17.07'],
  ['Shell', 'Hammond 1591XXCSFLBK', 'DigiKey 2357879', '$7.32', '—'],
]
const PARTS_TOTAL = '$60.58'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')

const facesHtml = sensorFaces()
  .map((face) => {
    const [size, note] = SIZES[face.name]
    return `<figure class="view">
        <svg viewBox="${face.viewBox}" role="img" aria-label="${face.name} view">${forPrint(face.svg)}</svg>
        <figcaption><b>${face.name}</b><span>${esc(size)}</span><span class="dim">${esc(note)}</span></figcaption>
      </figure>`
  })
  .join('\n')

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${TITLE} — ${PART} rev ${REV}</title>
<style>
  @page { size: letter; margin: 14mm; }

  :root {
    /* The drawings, recoloured for paper: light fills, dark outlines. */
    --sn-hi: #ffffff;
    --sn-mid: #f3f4f1;
    --sn-lo: #dcdeda;
    /* A fill, not the line colour — the outlines are black via .sn-ink below.
       Keeping this mid grey stops the shaded end face printing as a slab. */
    --sn-deep: #a6a8a3;
    --sn-rim: #b0b0b0;
    --sn-plate-hi: #ffffff;
    --sn-plate-lo: #eaebe7;
    --sn-gasket: #d7ddd2;
    --sn-probe-hi: #f4f4f2;
    --sn-probe-mid: #dedede;
    --sn-probe-lo: #c2c2be;
    --sn-lens-hi: #ffffff;
    --sn-lens-lo: #d4d4d0;
    --sn-shadow: transparent;
  }

  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; }
  body {
    font: 10pt/1.45 "Helvetica Neue", Arial, "Segoe UI", sans-serif;
    color: #111;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet { page-break-after: always; break-after: page; }
  .sheet:last-child { page-break-after: auto; break-after: auto; }

  /* title block */
  .title { display: flex; align-items: flex-end; gap: 16px; border-bottom: 1.5px solid #111; padding-bottom: 7px; }
  .title h1 { margin: 0; font-size: 16pt; font-weight: 700; letter-spacing: -0.01em; }
  .title .sub { margin: 2px 0 0; font-size: 9pt; color: #555; }
  .title dl { display: flex; gap: 14px; margin: 0 0 1px auto; font-size: 8.5pt; }
  .title dl div { text-align: right; }
  .title dt { color: #666; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.06em; }
  .title dd { margin: 0; font-weight: 600; }

  h2 { margin: 14px 0 7px; font-size: 10.5pt; text-transform: uppercase; letter-spacing: 0.08em; color: #444; }
  h2:first-of-type { margin-top: 12px; }

  /* the three-quarter and the key sizes beside it */
  .lead { display: grid; grid-template-columns: 1.25fr 1fr; gap: 14px; align-items: start; margin-top: 10px; }
  .lead figure { margin: 0; border: 0.8px solid #ccc; padding: 4px; }
  .lead svg { display: block; width: 100%; height: auto; }
  .lead figcaption { margin-top: 3px; font-size: 8pt; color: #555; }
  .key { margin: 0; font-size: 9pt; }
  .key div { display: flex; justify-content: space-between; gap: 10px; padding: 4.5px 0; border-bottom: 0.6px solid #ddd; }
  .key dt { color: #555; }
  .key dd { margin: 0; font-weight: 600; text-align: right; }

  /* the six faces */
  .views { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .view { margin: 0; border: 0.8px solid #ccc; padding: 4px 5px 5px; break-inside: avoid; }
  .view svg { display: block; width: 100%; height: auto; }
  .view figcaption { margin-top: 2px; font-size: 7.5pt; line-height: 1.35; }
  .view b { display: block; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.06em; }
  .view span { display: block; }
  .view .dim { color: #666; }

  table { width: 100%; border-collapse: collapse; font-size: 9pt; }
  th, td { text-align: left; padding: 5px 8px 5px 0; border-bottom: 0.6px solid #ddd; vertical-align: top; }
  th { font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.06em; color: #666; font-weight: 600; }
  td.n, th.n { text-align: right; padding-right: 0; white-space: nowrap; }
  tr.total td { font-weight: 700; border-top: 1.2px solid #111; border-bottom: 0; }
  .spec th { width: 92px; color: #111; text-transform: none; letter-spacing: 0; font-size: 9pt; font-weight: 600; padding-right: 12px; }

  .note { margin: 10px 0 0; font-size: 8.5pt; line-height: 1.5; color: #444; }
  .note b { color: #111; }
  .foot { margin-top: 14px; padding-top: 6px; border-top: 0.6px solid #ccc; font-size: 7.5pt; color: #666; display: flex; justify-content: space-between; gap: 12px; }

  .sn-defs { position: absolute; width: 0; height: 0; overflow: hidden; }
  .sn-ink { fill: none; stroke: #111; stroke-width: 0.9; stroke-linejoin: round; stroke-linecap: round; }
  .sn-ink-soft { fill: none; stroke: #111; stroke-width: 0.6; opacity: 0.55; stroke-linecap: round; }
  .sn-rim { fill: none; stroke: #b4b4b4; stroke-width: 0.6; stroke-linecap: round; }
  .sn-etch { font-family: "Courier New", monospace; font-size: 6.4px; fill: #333; }
  .sn-etch-dim { font-size: 5.6px; opacity: 0.8; }
</style>
</head>
<body>

<section class="sheet">
  <header class="title">
    <div>
      <h1>${TITLE}</h1>
      <p class="sub">The unit that mounts under a bin lid and reports how full the bin is.</p>
    </div>
    <dl>
      <div><dt>Part</dt><dd>${PART}</dd></div>
      <div><dt>Rev</dt><dd>${REV}</dd></div>
      <div><dt>Date</dt><dd>${DATE}</dd></div>
      <div><dt>Units</dt><dd>mm</dd></div>
    </dl>
  </header>

  <div class="lead">
    <figure>
      ${forPrint(sensorHeroHtml())}
      <figcaption>Three-quarter from below — the face that looks into the bin.</figcaption>
    </figure>
    <dl class="key">
      <div><dt>Shell</dt><dd>${L} × ${W} × ${H} mm</dd></div>
      <div><dt>Over the flanges</dt><dd>${L + FLANGE.out * 2} × ${W + FLANGE.out * 2} mm</dd></div>
      <div><dt>Bolt centres</dt><dd>${BOLT_PITCH_LONG} × ${BOLT_PITCH_ACROSS} mm</dd></div>
      <div><dt>Bolt holes</dt><dd>4 × Ø${FLANGE.hole} mm</dd></div>
      <div><dt>Probe</dt><dd>Ø${PROBE.d} mm, ${PROBE.out} mm proud</dd></div>
      <div><dt>Probe axis</dt><dd>${PROBE.x} mm from the left end</dd></div>
      <div><dt>Gland</dt><dd>Ø${GLAND.d} mm, right end</dd></div>
      <div><dt>Clearance needed</dt><dd>${H + PROBE.out} mm below the lid</dd></div>
    </dl>
  </div>

  <h2>The six faces</h2>
  <div class="views">
${facesHtml}
  </div>

  <p class="note"><b>Read this before building from it.</b> Only the ${L} × ${W} × ${H} mm shell is a
  datasheet figure. The probe, flanges, gland and bolt pattern are drawn to proportion to show the
  shape and the fit — check every one against the real parts before drilling a lid or cutting a
  shell.</p>

  <div class="foot"><span>${TITLE} · ${PART} rev ${REV}</span><span>Sheet 1 of 2</span></div>
</section>

<section class="sheet">
  <header class="title">
    <div>
      <h1>Specification and parts</h1>
      <p class="sub">${TITLE} · ${PART}</p>
    </div>
    <dl>
      <div><dt>Rev</dt><dd>${REV}</dd></div>
      <div><dt>Date</dt><dd>${DATE}</dd></div>
    </dl>
  </header>

  <h2>Specification</h2>
  <table class="spec">
    <tbody>
      ${SPECS.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('\n      ')}
    </tbody>
  </table>

  <h2>Parts</h2>
  <table>
    <thead><tr><th>Part</th><th>Component</th><th>Distributor</th><th class="n">Qty 1</th><th class="n">Qty 100+</th></tr></thead>
    <tbody>
      ${PARTS.map(([a, b, c, d, e]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td><td class="n">${d}</td><td class="n">${e}</td></tr>`).join('\n      ')}
      <tr class="total"><td>Components only</td><td colspan="2">Not a production bill of materials</td><td class="n">${PARTS_TOTAL}</td><td class="n">—</td></tr>
    </tbody>
  </table>

  <p class="note"><b>What that total leaves out.</b> Prices are 1-unit DigiKey pricing checked
  2026-08-18 and will have moved. PCB fabrication and assembly, the antenna, connectors, passives,
  mounting hardware, labour and FCC/IC certification are not in it. It is the cost of four parts,
  not the cost of a sensor.</p>

  <p class="note"><b>How the reading works.</b> The probe measures the distance down to the rubbish.
  The empty depth from the probe face to the bin floor is measured once when the sensor is
  installed, and the dashboard turns the two numbers into a percentage: fill % = (D − d) ÷ D. A bin
  joins the crew's list at 50% and is marked full above 85%. A sensor that has not reported for six
  hours is flagged offline, so a dead sensor is never read as an empty bin.</p>

  <div class="foot"><span>${TITLE} · ${PART} rev ${REV}</span><span>Sheet 2 of 2</span></div>
</section>

</body>
</html>
`

mkdirSync(here, { recursive: true })
const htmlPath = path.join(here, 'sensor-sheet.html')
const pdfPath = path.join(here, 'sensor-sheet.pdf')
writeFileSync(htmlPath, html)

const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage()
  await page.goto(`file://${htmlPath.replace(/\\/g, '/')}`, { waitUntil: 'load' })
  await page.pdf({ path: pdfPath, format: 'Letter', printBackground: true, preferCSSPageSize: true })
} finally {
  await browser.close()
}

console.log(`Wrote:\n  ${htmlPath}\n  ${pdfPath}`)
