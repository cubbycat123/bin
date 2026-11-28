// Builds the OLD probe-based sensor as printable STLs, 1:1 in millimetres:
//
//   sensor-module.stl      a solid mock-up of the whole module, to hold and show
//   sensor-case-body.stl   a hollow tray the electronics sit in
//   sensor-case-lid.stl    its lid, with the collar the probe looks through
//
//   node drawings/make-stl.mjs
//
// SUPERSEDED: these are shaped around the A02YYUW ultrasonic probe and a RAK
// radio module, the parts priced in Financials/unit-economics.md. The working
// prototype now uses a Heltec WiFi LoRa 32 V3 and a VL53L0X — see
// make-case.mjs, which is the one to build from.
//
// Outside sizes come from ad-website/src/sensor.js, the same constants the
// drawings and the website use. Sizes that only exist once the thing is
// printed — wall thickness, posts, rebate — are set here.
//
// Each part is modelled in the orientation it should print in: flat face on
// the bed, nothing needing support.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SENSOR } from '../ad-website/src/sensor.js'
import { LAP, box, build, cylinderX, cylinderZ, emit, inFrame, plateWithHole, tubeZ } from './mesh.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { L, W, H, FLANGE, PROBE, GLAND } = SENSOR

const WALL = 2.4 // side walls
const FLOOR = 3 // the floor, and the flange tabs, which are flush with it
const LID = 2.4 // lid thickness
const FIT = 0.15 // slip clearance per side between lid and rebate
const BORE = PROBE.d + 0.4 // the probe is a push fit through the collar
const COLLAR = PROBE.d / 2 + 3 // outer radius of the collar around it
const POST = { r: 4, pilot: 1.25 } // screw posts: M3 self-tapping into the pilot
const CLEAR = 1.7 // M3 clearance holes in the lid
const GLAND_Z = 16 // height of the antenna hole up the end wall

const REBATE = H - LID // the lid drops in from here and finishes flush
const SEAT = { x0: WALL / 2, y0: WALL / 2, x1: L - WALL / 2, y1: W - WALL / 2 }
const POSTS = [[8, 8], [L - 8, 8], [8, W - 8], [L - 8, W - 8]]

/** The four flange tabs, each with its bolt hole, flush with the floor. */
function flanges(thickness) {
  const tabs = [
    [22, -FLANGE.out, 22 + FLANGE.w, LAP],
    [L - 22 - FLANGE.w, -FLANGE.out, L - 22, LAP],
    [22, W - LAP, 22 + FLANGE.w, W + FLANGE.out],
    [L - 22 - FLANGE.w, W - LAP, L - 22, W + FLANGE.out],
  ]
  for (const [x0, y0, x1, y1] of tabs) {
    plateWithHole(x0, y0, x1, y1, 0, thickness, (x0 + x1) / 2, (y0 + y1) / 2, FLANGE.hole / 2)
  }
}

/** A solid block in the module's shape: to hold, to show, to offer up to a lid. */
function solidModule() {
  box(0, 0, 0, L, W, H)
  flanges(FLOOR)
  cylinderZ(PROBE.x, W / 2, PROBE.d / 2, H - LAP, H + PROBE.out)
  cylinderX(W / 2, GLAND_Z, GLAND.d / 2, L - LAP, L + GLAND.out)
}

/** The tray: floor, walls, a rebate for the lid, screw posts, antenna hole. */
function caseBody() {
  box(0, 0, 0, L, W, FLOOR)
  flanges(FLOOR)

  // Walls, full thickness up to the rebate, then thinner so the lid drops in.
  // The +x wall is built separately: the antenna hole goes through it.
  box(0, 0, FLOOR - LAP, WALL, W, REBATE)
  box(WALL - LAP, 0, FLOOR - LAP, L - WALL + LAP, WALL, REBATE)
  box(WALL - LAP, W - WALL, FLOOR - LAP, L - WALL + LAP, W, REBATE)
  for (const [x0, x1] of [[0, WALL / 2], [L - WALL / 2, L]]) box(x0, 0, REBATE - LAP, x1, W, H)
  for (const [y0, y1] of [[0, WALL / 2], [W - WALL / 2, W]]) {
    box(WALL / 2 - LAP, y0, REBATE - LAP, L - WALL / 2 + LAP, y1, H)
  }

  // The end wall with the antenna hole, built lying in its own plane and
  // stood up: local u runs along y, v up z, w across the wall's thickness.
  inFrame(
    (p) => [L - WALL + p[2], p[0], p[1]],
    () => {
      box(0, FLOOR - LAP, 0, 22 + LAP, REBATE, WALL)
      box(45 - LAP, FLOOR - LAP, 0, W, REBATE, WALL)
      plateWithHole(22, FLOOR, 45, REBATE, 0, WALL, W / 2, GLAND_Z, GLAND.d / 2)
    },
  )

  for (const [x, y] of POSTS) tubeZ(x, y, POST.r, POST.pilot, FLOOR - LAP, REBATE)
}

/**
 * The lid, lying the way it prints: flat face on the bed, the probe collar
 * standing up. Its holes are cut by splitting the plate into rectangles with
 * one hole each — the plate keeps the body's x and y, so every hole sits at
 * the number the drawings give it.
 */
function caseLid() {
  const x0 = SEAT.x0 + FIT
  const y0 = SEAT.y0 + FIT
  const x1 = SEAT.x1 - FIT
  const y1 = SEAT.y1 - FIT
  const midY = W / 2
  const [cx, cy] = [PROBE.x, W / 2]

  plateWithHole(x0, y0, 20 + LAP, midY + LAP, 0, LID, POSTS[0][0], POSTS[0][1], CLEAR)
  plateWithHole(x0, midY, 20 + LAP, y1, 0, LID, POSTS[2][0], POSTS[2][1], CLEAR)
  plateWithHole(20, y0, 60 + LAP, y1, 0, LID, cx, cy, BORE / 2)
  box(60, y0, 0, 101 + LAP, y1, LID)
  plateWithHole(101, y0, x1, midY + LAP, 0, LID, POSTS[1][0], POSTS[1][1], CLEAR)
  plateWithHole(101, midY, x1, y1, 0, LID, POSTS[3][0], POSTS[3][1], CLEAR)

  tubeZ(cx, cy, COLLAR, BORE / 2, LID - LAP, LID + PROBE.out)
}

const PARTS = [
  ['sensor-module.stl', 'Binlet sensor module BL-SM-01 solid mock-up', solidModule],
  ['sensor-case-body.stl', 'Binlet sensor case BL-SM-01 body', caseBody],
  ['sensor-case-lid.stl', 'Binlet sensor case BL-SM-01 lid', caseLid],
]

let bad = 0
for (const [file, title, fn] of PARTS) bad += emit(path.join(here, file), title, build(fn))
if (bad) {
  console.error('\nSome surface is not closed — do not print this.')
  process.exitCode = 1
}
