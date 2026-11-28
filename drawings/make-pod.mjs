// The Binlet BL-100 pod, built to match the three.js concept in the repo at
// github.com/cubbycat123/binsight-3d-model — that repository still carries the
// old name, but the product is Binlet. Same shapes, same positions, same
// colours, taken straight out of that page's source.
//
//   node drawings/make-pod.mjs
//
// Writes:
//   bl100-pod.stl   the printed parts only, one solid, ready to slice
//   bl100-pod.3mf   the same parts coloured, plus the bought-in parts as
//                   separate objects named "(not printed)", so a picture can
//                   show where they go without putting them on the bed
//
// WHAT IS PRINTED. The two shells, the gasket, the parting line and the corner
// bumpers — the housing. The antenna, the cable gland, the screws, the status
// light and the transducer itself are bought parts: they are kept in the 3MF,
// flagged, and preview.mjs draws them as dotted outlines. They are left out of
// the STL entirely, which also drops the height from 78 mm to about 37 mm and
// gets rid of the floating screw shanks.
//
// That page builds in three.js units with Y up and says "dimensions not
// final". Here one unit is SCALE millimetres and Z is up, so a point (X, Y, Z)
// over there is (X, -Z, Y) here. The model sits with its lowest point on z = 0.
//
// Left out altogether, being finer than a nozzle at this size: the lens
// grooves, the gland's thread ridges, the antenna's pivot end-caps and the
// weep holes. The printed label and the sticker are textures in that page
// rather than geometry, so there is nothing to export.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  build,
  coneTubeZ,
  coneZ,
  cylinderX,
  emit,
  inFrame,
  roundedBox,
  sphereAt,
  torusZ,
} from './mesh.mjs'
import { writeThreeMF } from './threemf.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const SCALE = 10 // one unit of their model, in millimetres

// Colours lifted from the materials in that page.
const C = {
  top: '#F2F3F2', // matTop — off-white shell
  bottom: '#394047', // matBottom — dark slate shell
  gasket: '#0D9488', // matGasket — the teal seal
  seam: '#20262B', // matSeam — the parting line
  lens: '#0E1113', // matLens — the transducer face
  joint: '#2E343A', // matJoint — painted metal: antenna swivel, gland
  alu: '#B9BEC1', // matAlu — screws and the light's bezel
  bumper: '#272D31', // matBumper — the corner guards
  led: '#8EF5C0', // matLed — the status light
}

// A box given the way three.js gives it: size and centre, Y up.
const slab = (w, h, d, [cx, cy, cz], r, bores = []) =>
  roundedBox(cx - w / 2, -cz - d / 2, cy - h / 2, cx + w / 2, -cz + d / 2, cy + h / 2, r, { bores })

const GLAND = [5.5, -1.8, -0.85] // their (5.5, -0.85, 1.8), turned Z up
const SWIVEL = [4.0, 2.6, 1.6] // their (4.0, 1.6, -2.6)
const LIGHT = [-3.6, 2.3] // their (-3.6, ., -2.3)

// Openings for the parts that get fitted. Each one is a little smaller than
// the flange of the part that covers it, so nothing shows through the gap.
const WINDOW = 1.8 // transducer looks out through this; its lens is 1.72
const ANT_HOLE = 0.4 // antenna stem; its collar is 0.46, so the collar sits on a lip
// Not bored, and why: the status light would be a second hole in the same
// face, the cable gland needs one through a side wall rather than the floor,
// and the two screws stand clear of the shell in the original, so there is
// nothing under them to drill. All three want a real boolean, not this.

// ---- the housing: this is what gets printed --------------------------------

const PRINTED = [
  ['Top shell', C.top, () => {
    // the antenna stem passes through the top face
    slab(11, 1.9, 8, [0, 0.65, 0], 0.38, [{ x: SWIVEL[0], y: SWIVEL[1], r: ANT_HOLE }])
    for (const z of [2.4, 2.85, 3.3]) slab(6.5, 0.1, 0.24, [0, 1.62, z], 0.04) // stiffening ribs
    for (const sz of [1, -1]) {
      for (const bx of [-3.4, 0, 3.4]) slab(0.55, 0.8, 0.22, [bx, -0.2, sz * 3.98], 0.1) // screw bosses
    }
  }],

  ['Base shell', C.bottom, () => {
    // the transducer window runs right through the floor and the boss below it
    slab(11, 1.3, 8, [0, -0.95, 0], 0.3, [{ x: 0, y: 0, r: WINDOW }])
    coneTubeZ(0, 0, 2.5, 2.85, WINDOW, -1.88, -1.52) // tapered boss, bored out
    torusZ(0, 0, 2.15, 0.13, -1.9) // guard lip
  }],

  ['Gasket', C.gasket, () => slab(11.1, 0.18, 8.1, [0, -0.3, 0], 0.09)],

  ['Parting line', C.seam, () => slab(11.04, 0.06, 8.04, [0, -0.175, 0], 0.03)],

  ['Corner bumpers', C.bumper, () => {
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) slab(1.6, 3.5, 1.6, [sx * 5.15, 0, sz * 3.65], 0.5)
    }
  }],
]

// ---- bought parts: shown as dotted outlines, never printed -----------------

const FITTED = [
  ['Transducer', C.lens, () => coneZ(0, 0, 1.72, 1.72, -1.91, -1.81)],

  ['Antenna', C.joint, () => {
    const [ax, ay, az] = SWIVEL
    coneZ(ax, ay, 0.46, 0.4, az, az + 0.34) // collar
    cylinderX(ay, az + 0.52, 0.36, ax - 0.36, ax + 0.36) // hinge knuckle
    // The rod pivots at the knuckle and leans back 0.22 rad about x, so it is
    // built straight and then stood up in a frame tilted by that much.
    const t = -0.22
    inFrame(
      (p) => [
        ax + p[0],
        ay + p[1] * Math.cos(t) - p[2] * Math.sin(t),
        az + 0.52 + p[1] * Math.sin(t) + p[2] * Math.cos(t),
      ],
      () => {
        coneZ(0, 0, 0.19, 0.19, 0, 3.6)
        sphereAt(0, 0, 3.6, 0.19)
      },
    )
  }],

  ['Cable gland', C.joint, () => {
    const [gx, gy, gz] = GLAND
    cylinderX(gy, gz, 0.5, gx, gx + 0.3) // nut
    cylinderX(gy, gz, 0.34, gx + 0.29, gx + 0.71) // threaded collar
    inFrame((p) => [gx + 0.85 + p[2], gy + p[0], gz + p[1]], () => coneZ(0, 0, 0.27, 0.2, 0, 0.3))
  }],

  ['Screws', C.alu, () => {
    for (const sx of [1, -1]) {
      torusZ(sx * 5.87, 0, 0.34, 0.055, 1.615) // sealing washer
      coneZ(sx * 5.87, 0, 0.3, 0.27, 1.61, 1.75) // pan head
      sphereAt(sx * 5.87, 0, 1.75, 0.27, { half: true, squash: 0.35 })
      coneZ(sx * 5.87, 0, 0.2, 0.2, 1.015, 1.665) // shank
    }
  }],

  ['Status light', C.led, () => {
    coneZ(-3.6, 2.3, 0.36, 0.36, 1.55, 1.65) // bezel
    sphereAt(-3.6, 2.3, 1.68, 0.17)
  }],
]

// ---- build, scale, drop onto the bed ---------------------------------------

const make = (list, printed) =>
  list.map(([name, colour, fn]) => ({
    name: printed ? name : `${name} (not printed)`,
    colour,
    printed,
    triangles: build(fn),
  }))

const parts = [...make(PRINTED, true), ...make(FITTED, false)]
const lowest = Math.min(...parts.flatMap((p) => p.triangles.flatMap((t) => t.v.map((v) => v[2]))))

for (const part of parts) {
  part.triangles = part.triangles.map((t) => ({
    n: t.n,
    v: t.v.map(([x, y, z]) => [x * SCALE, y * SCALE, (z - lowest) * SCALE]),
  }))
}

const printable = parts.filter((p) => p.printed).flatMap((p) => p.triangles)
const bad = emit(path.join(here, 'bl100-pod.stl'), 'Binlet BL-100 pod, printed parts', printable)
const { bytes } = writeThreeMF(path.join(here, 'bl100-pod.3mf'), 'Binlet BL-100 pod', parts)
console.log(`bl100-pod.3mf${' '.repeat(16)}${String(parts.length).padStart(5)} objects  ${(bytes / 1024).toFixed(0)} kB  coloured`)

const span = (tris, i) => {
  const vals = tris.flatMap((t) => t.v.map((p) => p[i]))
  return Math.max(...vals) - Math.min(...vals)
}
console.log(`\nAt ${SCALE} mm per unit:`)
console.log(`  printed   ${[0, 1, 2].map((i) => span(printable, i).toFixed(1)).join(' × ')} mm`)
console.log(`  with the bought parts fitted   ${[0, 1, 2].map((i) => span(parts.flatMap((p) => p.triangles), i).toFixed(1)).join(' × ')} mm`)
console.log('\nPrinted:')
for (const p of parts.filter((x) => x.printed)) console.log(`  ${p.colour}  ${p.name}`)
console.log('Fitted afterwards, drawn as dotted outlines:')
for (const p of parts.filter((x) => !x.printed)) console.log(`  ${p.colour}  ${p.name.replace(' (not printed)', '')}`)

if (bad) {
  console.error('\nSome surface is not closed — do not print this.')
  process.exitCode = 1
}
