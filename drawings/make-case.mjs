// BL-100: the sensor as it is actually being built — a Heltec WiFi LoRa 32 V3
// board, a VL53L0X laser distance sensor on I2C, and a LiPo cell — plus a case
// that holds the three of them under a bin lid.
//
//   node drawings/make-case.mjs
//
// Writes, all 1:1 in millimetres:
//
//   bl100-heltec-v3.stl   outline of the board
//   bl100-vl53l0x.stl     outline of the distance sensor breakout
//   bl100-battery.stl     outline of the cell
//   bl100-stack.stl       the three of them where they sit relative to each other
//   bl100-case-body.stl   the tray, printed floor down
//   bl100-case-lid.stl    the lid, printed flat, with the sensor window
//
// HOW IT SITS IN A BIN. The floor is the face that bolts up against the
// underside of the bin lid; the case lid is the face looking down at the
// rubbish, and the VL53L0X looks through its window. So z grows downwards
// once installed, and the case is opened from below without unbolting it.
//
// WHERE THE NUMBERS COME FROM. Only the board's outside size is published;
// the rest is measured off a reseller page or assumed outright, and every one
// is flagged below. The script prints the list when it runs. Measure your own
// parts with calipers and change the numbers here — nothing else needs to move.

import path from 'node:path'
import { writeThreeMF } from './threemf.mjs'
import { fileURLToPath } from 'node:url'
import {
  LAP,
  box,
  build,
  cylinderZ,
  emit,
  loftSolid,
  octagon,
  place,
  plateWithHole,
  prismZ,
  tubeZ,
  wallSegment,
  wallWithHole,
  wallWithSlot,
} from './mesh.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

// ---- the parts, and how much to trust each number --------------------------

const PARTS = {
  board: {
    size: [50.2, 25.5, 10.2],
    what: 'Heltec WiFi LoRa 32 V3 (ESP32-S3 + SX1262 + 0.96" OLED)',
    source: 'heltec.org product page: "50.2 * 25.5 * 10.2 mm". It does not say whether that height includes the OLED or the headers.',
    trust: 'published, basis unstated',
  },
  sensor: {
    size: [21, 18, 3],
    what: 'VL53L0X time-of-flight distance sensor breakout',
    source: 'adafruit.com product 3317: 21.0 × 18.0 × 2.8 mm. Pololu 2490 is a different board at 13 × 18 × 2 mm.',
    trust: 'reseller page — check which breakout you have',
  },
  battery: {
    size: [50, 34, 10],
    what: 'single-cell LiPo, SH1.25-2 lead into the board',
    source: 'ASSUMED: a 103450 pouch, about 2000 mAh. Nobody has specified the cell yet.',
    trust: 'assumed — measure yours',
  },
}

// Measured a part? Give it on the command line rather than editing this file:
//
//   node drawings/make-case.mjs --battery 52x35x11
//   node drawings/make-case.mjs --battery 52x35x11 --sensor 13x18x2
//
// Length × width × thickness in mm, at the part's fattest, heat-shrink and
// tape included. Everything downstream — the case size, the stack heights, the
// screw posts — is worked out from these three, so nothing else has to change.
for (const [i, arg] of process.argv.entries()) {
  const key = arg.startsWith('--') ? arg.slice(2) : null
  if (!key) continue
  if (!(key in PARTS)) {
    console.error(`Unknown part "--${key}". Expected one of: ${Object.keys(PARTS).join(', ')}.`)
    process.exit(1)
  }
  const given = process.argv[i + 1] || ''
  const size = given.split(/[x×*]/i).map(Number)
  if (size.length !== 3 || size.some((n) => !(n > 0))) {
    console.error(`--${key} needs a size like 52x35x11 (length x width x thickness in mm), got "${given}".`)
    process.exit(1)
  }
  PARTS[key].size = size
  PARTS[key].source = `measured and given on the command line as ${size.join(' × ')} mm`
  PARTS[key].trust = 'measured'
}

const PCB = 1.6 // every breakout board here is standard 1.6 mm stock
const USB = { w: 9.2, h: 3.4 } // USB-C receptacle, nominal; cut-out adds clearance
const ANTENNA_HOLE = 6.5 // clearance for a U.FL pigtail or an SMA bulkhead

// ---- case construction -----------------------------------------------------

const WALL = 2.4
const FLOOR = 3 // floor, and the flange tabs, flush with it
const LID = 2.4
const FIT = 0.15 // slip clearance per side between lid and rebate
const GAP = 1.5 // air between one part and the next
const SLACK = 1.0 // clearance around a part in its pocket, per side
const POST = { r: 4, pilot: 1.25 } // M3 self-tappers into the pilot holes
const CLEAR = 1.7 // M3 clearance hole in the lid
const RAIL = { thick: 1, over: 3 } // ledge the board rests on, and how far under it
const FLANGE = { out: 9, w: 16, hole: 4.5, from: 18 }
const WINDOW = 10 // what the VL53L0X looks through
const BEVEL = WALL / 2 // corners cut at 45°, and the same round the top and bottom edges

// The stack, measured up from the inside face of the floor.
const Z = {}
Z.battery = FLOOR
Z.board = Z.battery + PARTS.battery.size[2] + GAP
Z.sensorTop = Z.board + PARTS.board.size[2] + GAP + PARTS.sensor.size[2]

// The cavity has to take the longest part with a screw post clear at each end,
// and be wide enough that the corner posts miss the board altogether — that is
// what lets the board slide right up to the wall its USB-C port pokes through.
const round = (n) => Math.ceil(n * 2) / 2 // keep sizes on half-millimetres
const CASE = {
  l: round(Math.max(PARTS.board.size[0], PARTS.battery.size[0]) + 4 * POST.r + 6 + 2 * WALL),
  w: round(
    Math.max(PARTS.battery.size[1] + 2 * SLACK, PARTS.board.size[1] + 4 * POST.r + 1) + 2 * WALL,
  ),
  h: round(Z.sensorTop - FLOOR + GAP + FLOOR + LID),
}

const IN = { x0: WALL, y0: WALL, x1: CASE.l - WALL, y1: CASE.w - WALL }
const REBATE = CASE.h - LID
const SEAT = { x0: WALL / 2, y0: WALL / 2, x1: CASE.l - WALL / 2, y1: CASE.w - WALL / 2 }
const POSTS = [
  [IN.x0 + POST.r, IN.y0 + POST.r],
  [IN.x1 - POST.r, IN.y0 + POST.r],
  [IN.x0 + POST.r, IN.y1 - POST.r],
  [IN.x1 - POST.r, IN.y1 - POST.r],
]

/** An extent for a part of this size, centred across the case unless told otherwise. */
function at([l, w], z, h, x = (CASE.l - l) / 2) {
  const y = (CASE.w - w) / 2
  return { x0: x, y0: y, x1: x + l, y1: y + w, z0: z, z1: z + h, cx: x + l / 2, cy: CASE.w / 2 }
}

const AT = {
  // The cell sits in the middle, where neither end's posts reach it.
  battery: at(PARTS.battery.size, Z.battery, PARTS.battery.size[2]),
  // The board goes hard against the USB-C wall, so a cable can reach the port.
  board: at(PARTS.board.size, Z.board, PARTS.board.size[2], IN.x0 + 1),
  // The sensor hangs off the lid, looking straight through its window.
  sensor: at(PARTS.sensor.size, REBATE - PARTS.sensor.size[2], PARTS.sensor.size[2]),
}

// ---- the components, as outlines -------------------------------------------

/**
 * The Heltec board as an envelope, not a replica: a block of exactly the
 * published 50.2 × 25.5 × 10.2 mm, which is the one figure anybody states, with
 * the OLED and the headers marked as shallow detail on the top face so it
 * reads the right way up. Component heights are not published, so modelling
 * them would be invention; the envelope is what a fit check needs anyway.
 */
function heltec() {
  const [l, w, h] = PARTS.board.size
  box(0, 0, 0, l, w, h - 0.6)
  box(l * 0.12, w * 0.18, h - 0.6 - LAP, l * 0.12 + 26, w * 0.18 + 13, h) // OLED
  for (const y of [1.2, w - 3.7]) box(l * 0.1, y, h - 0.9, l * 0.9, y + 2.5, h - 0.3) // headers
  box(-1.2, (w - USB.w) / 2, PCB, 1.6, (w + USB.w) / 2, PCB + USB.h) // USB-C, past the end
}

/** The VL53L0X breakout: PCB, the sensor can, the two optical windows. */
function vl53l0x() {
  const [l, w] = PARTS.sensor.size
  box(0, 0, 0, l, w, PCB)
  box(l / 2 - 2.4, w / 2 - 1.3, PCB, l / 2 + 2.4, w / 2 + 1.3, PCB + 1) // the chip
  for (const dx of [-1.2, 1.2]) cylinderZ(l / 2 + dx, w / 2, 0.8, PCB + 1, PCB + 1.4)
}

/** The cell: a pouch with its lead coming off one end. */
function battery() {
  const [l, w, h] = PARTS.battery.size
  box(0, 0, 0, l, w, h)
  box(-6, w / 2 - 4, h / 2 - 1.2, 0 + LAP, w / 2 + 4, h / 2 + 1.2) // the taped lead
}

/** The three of them where they sit relative to each other, case removed. */
function stack() {
  place(build(battery), [AT.battery.x0, AT.battery.y0, AT.battery.z0])
  place(build(heltec), [AT.board.x0, AT.board.y0, AT.board.z0])
  place(build(vl53l0x), [AT.sensor.x0, AT.sensor.y0, AT.sensor.z0])
}

// ---- the case --------------------------------------------------------------

/** Four bolt tabs on the floor plane, to bolt the case up into the bin lid. */
function flanges() {
  const xs = [FLANGE.from, CASE.l - FLANGE.from - FLANGE.w]
  for (const x of xs) {
    plateWithHole(x, -FLANGE.out, x + FLANGE.w, LAP, 0, FLOOR, x + FLANGE.w / 2, -FLANGE.out / 2, FLANGE.hole / 2)
    plateWithHole(x, CASE.w - LAP, x + FLANGE.w, CASE.w + FLANGE.out, 0, FLOOR, x + FLANGE.w / 2, CASE.w + FLANGE.out / 2, FLANGE.hole / 2)
  }
}

function caseBody() {
  // The outline is an octagon, not a rectangle: the four corners are cut at
  // 45° so the case has bevelled edges rather than sharp ones. OUT_IN is the
  // same outline pulled in by one bevel, which gives the band of material that
  // runs round the bottom edge and the top rim.
  const OUT = octagon(0, 0, CASE.l, CASE.w, BEVEL)
  const OUT_IN = octagon(BEVEL, BEVEL, CASE.l - BEVEL, CASE.w - BEVEL, BEVEL)
  const CAV = octagon(WALL, WALL, CASE.l - WALL, CASE.w - WALL, BEVEL)
  const RIM = octagon(WALL / 2, WALL / 2, CASE.l - WALL / 2, CASE.w - WALL / 2, BEVEL)
  const next = (i) => (i + 1) % OUT.length

  // Floor: a bevel running round the bottom edge, then the slab itself.
  loftSolid(OUT_IN, 0, OUT, BEVEL)
  prismZ(OUT, BEVEL - LAP, FLOOR)
  flanges()

  // The wall, one segment per side of the octagon. Sides 2 and 6 are the two
  // ends, which carry openings and are built flat below; the rest, corners
  // included, are segments following the bevelled outline.
  for (let i = 0; i < OUT.length; i++) {
    if (i === 2 || i === 6) continue
    wallSegment(OUT[i], OUT[next(i)], CAV[next(i)], CAV[i], FLOOR - LAP, REBATE)
  }

  // The USB-C end wall, and the antenna end wall, each with its opening. Both
  // run between the bevels, so they meet the corner segments squarely.
  const usbZ = Z.board + PCB
  wallWithSlot({
    axis: 'x',
    at: 0,
    thickness: WALL,
    u0: BEVEL,
    u1: CASE.w - BEVEL,
    v0: FLOOR - LAP,
    v1: REBATE,
    su0: (CASE.w - USB.w - 3) / 2,
    su1: (CASE.w + USB.w + 3) / 2,
    sv0: usbZ - 1.5,
    sv1: usbZ + USB.h + 1.5,
  })
  wallWithHole({
    axis: 'x',
    at: CASE.l - WALL,
    thickness: WALL,
    u0: BEVEL,
    u1: CASE.w - BEVEL,
    v0: FLOOR - LAP,
    v1: REBATE,
    hu: CASE.w / 2,
    hv: Z.board + 4,
    hr: ANTENNA_HOLE / 2,
  })

  // The thinner rim the lid drops into, then a bevel round the very top edge.
  for (let i = 0; i < OUT.length; i++) {
    const j = next(i)
    wallSegment(OUT[i], OUT[j], RIM[j], RIM[i], REBATE - LAP, CASE.h - BEVEL)
    loftSolid(
      [OUT[i], OUT[j], RIM[j], RIM[i]],
      CASE.h - BEVEL - LAP,
      [OUT_IN[i], OUT_IN[j], RIM[j], RIM[i]],
      CASE.h,
    )
  }

  // Ledges the board rests on, with a stop at each end so it cannot slide.
  const railX0 = AT.board.x0 - 2
  const railX1 = AT.board.x1 + 2
  for (const [y0, y1] of [
    [IN.y0 - LAP, AT.board.y0 + RAIL.over],
    [AT.board.y1 - RAIL.over, IN.y1 + LAP],
  ]) {
    box(railX0, y0, Z.board - RAIL.thick, railX1, y1, Z.board)
  }
  for (const [x0, x1] of [[railX0, AT.board.x0], [AT.board.x1, railX1]]) {
    box(x0, AT.board.y0, Z.board - RAIL.thick, x1, AT.board.y1, Z.board + 2.5)
  }

  // A low fence around the cell so it cannot wander before the lid goes on.
  for (const [x0, y0, x1, y1] of [
    [AT.battery.x0 - 2.4, AT.battery.y0 - 2.4, AT.battery.x0 - 0.4, AT.battery.y1 + 2.4],
    [AT.battery.x1 + 0.4, AT.battery.y0 - 2.4, AT.battery.x1 + 2.4, AT.battery.y1 + 2.4],
  ]) {
    box(x0, y0, FLOOR - LAP, x1, y1, FLOOR + 4)
  }

  for (const [x, y] of POSTS) tubeZ(x, y, POST.r, POST.pilot, FLOOR - LAP, REBATE)
}

/**
 * The lid, lying the way it prints: outer face on the bed, the sensor's
 * locating ribs standing up. The plate keeps the body's x and y, so every
 * hole sits where the layout puts it.
 */
function caseLid() {
  const x0 = SEAT.x0 + FIT
  const y0 = SEAT.y0 + FIT
  const x1 = SEAT.x1 - FIT
  const y1 = SEAT.y1 - FIT
  const midY = CASE.w / 2
  const [wx, wy] = [AT.sensor.cx, AT.sensor.cy]
  const bandL = POSTS[0][0] + POST.r + 2
  const bandR = POSTS[1][0] - POST.r - 2

  // Four corner panels each carrying one screw hole, and a middle panel
  // carrying the window — one hole per rectangle is all the plate can cut.
  plateWithHole(x0, y0, bandL + LAP, midY + LAP, 0, LID, POSTS[0][0], POSTS[0][1], CLEAR)
  plateWithHole(x0, midY, bandL + LAP, y1, 0, LID, POSTS[2][0], POSTS[2][1], CLEAR)
  plateWithHole(bandL, y0, bandR + LAP, y1, 0, LID, wx, wy, WINDOW / 2)
  plateWithHole(bandR, y0, x1, midY + LAP, 0, LID, POSTS[1][0], POSTS[1][1], CLEAR)
  plateWithHole(bandR, midY, x1, y1, 0, LID, POSTS[3][0], POSTS[3][1], CLEAR)

  // Ribs that locate the breakout over the window, with one side left open
  // so the ribbon or the wires can leave.
  const p = {
    x0: AT.sensor.x0 - SLACK / 2,
    y0: AT.sensor.y0 - SLACK / 2,
    x1: AT.sensor.x1 + SLACK / 2,
    y1: AT.sensor.y1 + SLACK / 2,
  }
  const rib = 1.5
  const top = LID + PARTS.sensor.size[2] - 0.6
  box(p.x0 - rib, p.y0 - rib, LID - LAP, p.x0, p.y1 + rib, top)
  box(p.x1, p.y0 - rib, LID - LAP, p.x1 + rib, p.y1 + rib, top)
  box(p.x0, p.y0 - rib, LID - LAP, p.x1, p.y0, top)
}

// ---- write them out --------------------------------------------------------

// What each part is made of, so the colour file reads like the real thing
// rather than a grey block. On a multi-material printer these map to filaments.
const COLOUR = {
  body: '#3C5A45', // moss polycarbonate, the shell colour off the website
  lid: '#9FD38A', // leaf, so the two printed parts tell themselves apart
  board: '#1C2630', // the Heltec's near-black PCB
  sensor: '#6D28D9', // the VL53L0X breakout, purple as they come
  battery: '#A9B3A2', // a silver pouch cell
}

/** Move a built part without rebuilding it. */
const moved = (triangles, fn) =>
  triangles.map((t) => ({ n: t.n, v: t.v.map(fn) }))

/**
 * Everything in its assembled place, each piece its own colour.
 *
 * The lid is modelled lying the way it prints — outer face down, ribs up — so
 * here it is turned over onto the case: a half turn about the long axis, which
 * keeps the winding and so keeps every face pointing out.
 */
function assemblyParts() {
  const lid = moved(build(caseLid), ([x, y, z]) => [x, CASE.w - y, CASE.h - z])
  return [
    { name: 'Case body', colour: COLOUR.body, triangles: build(caseBody) },
    { name: 'Case lid', colour: COLOUR.lid, triangles: lid },
    { name: 'Heltec WiFi LoRa 32 V3', colour: COLOUR.board, triangles: moved(build(heltec), ([x, y, z]) => [x + AT.board.x0, y + AT.board.y0, z + AT.board.z0]) },
    { name: 'VL53L0X', colour: COLOUR.sensor, triangles: moved(build(vl53l0x), ([x, y, z]) => [x + AT.sensor.x0, y + AT.sensor.y0, z + AT.sensor.z0]) },
    { name: 'LiPo cell', colour: COLOUR.battery, triangles: moved(build(battery), ([x, y, z]) => [x + AT.battery.x0, y + AT.battery.y0, z + AT.battery.z0]) },
  ]
}

const OUT = [
  ['bl100-heltec-v3.stl', 'Binlet BL-100 Heltec WiFi LoRa 32 V3 outline', heltec],
  ['bl100-vl53l0x.stl', 'Binlet BL-100 VL53L0X breakout outline', vl53l0x],
  ['bl100-battery.stl', 'Binlet BL-100 LiPo cell outline', battery],
  ['bl100-stack.stl', 'Binlet BL-100 board, sensor and cell as they stack', stack],
  ['bl100-case-body.stl', 'Binlet BL-100 case body', caseBody],
  ['bl100-case-lid.stl', 'Binlet BL-100 case lid', caseLid],
]

console.log(`BL-100 case  ${CASE.l} × ${CASE.w} × ${CASE.h} mm outside, ` +
  `cavity ${(IN.x1 - IN.x0).toFixed(1)} × ${(IN.y1 - IN.y0).toFixed(1)} × ${(REBATE - FLOOR).toFixed(1)} mm\n`)

let bad = 0
for (const [file, title, fn] of OUT) bad += emit(path.join(here, file), title, build(fn))

// The same geometry again as 3MF, which carries colour where STL cannot.
const assembly = assemblyParts()
const printable = assembly.filter((p) => p.name.startsWith('Case'))
for (const [file, title, parts] of [
  ['bl100-assembly.3mf', 'Binlet BL-100 — case, board, sensor and cell assembled', assembly],
  ['bl100-case.3mf', 'Binlet BL-100 — the two printed parts', printable],
]) {
  const { bytes, objects } = writeThreeMF(path.join(here, file), title, parts)
  console.log(`${file.padEnd(28)} ${String(objects).padStart(5)} objects  ${(bytes / 1024).toFixed(0)} kB  coloured`)
}

console.log('\nStack, measured up from the inside of the floor:')
console.log(`  cell    ${Z.battery.toFixed(1)} to ${(Z.battery + PARTS.battery.size[2]).toFixed(1)} mm`)
console.log(`  board   ${Z.board.toFixed(1)} to ${(Z.board + PARTS.board.size[2]).toFixed(1)} mm`)
console.log(`  sensor  ${AT.sensor.z0.toFixed(1)} to ${AT.sensor.z1.toFixed(1)} mm, against the lid`)
console.log(`  board sits ${(AT.board.x0 - IN.x0).toFixed(1)} mm off the USB-C wall`)

console.log('\nWhere each size came from:')
for (const [key, p] of Object.entries(PARTS)) {
  console.log(`  ${key.padEnd(8)} ${p.size.join(' × ')} mm — ${p.trust}`)
  console.log(`           ${p.what}`)
  console.log(`           ${p.source}`)
}
// Does everything actually fit where it has been put? Boxes only, which is
// enough: the posts are the one round thing a part could run into.
const overlaps = (a, b) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1 && a.z0 < b.z1 && b.z0 < a.z1
const CAVITY_BOX = { x0: IN.x0, y0: IN.y0, z0: FLOOR, x1: IN.x1, y1: IN.y1, z1: REBATE }
const inside = (p) =>
  p.x0 >= CAVITY_BOX.x0 - 0.001 && p.x1 <= CAVITY_BOX.x1 + 0.001 &&
  p.y0 >= CAVITY_BOX.y0 - 0.001 && p.y1 <= CAVITY_BOX.y1 + 0.001 &&
  p.z0 >= CAVITY_BOX.z0 - 0.001 && p.z1 <= CAVITY_BOX.z1 + 0.001

console.log('\nFit:')
let clash = 0
for (const [name, p] of Object.entries(AT)) {
  const hits = POSTS.filter(([x, y]) =>
    overlaps(p, { x0: x - POST.r, y0: y - POST.r, z0: FLOOR, x1: x + POST.r, y1: y + POST.r, z1: REBATE }),
  )
  const ok = inside(p) && hits.length === 0
  if (!ok) clash++
  console.log(
    `  ${name.padEnd(8)} ${ok ? 'clear' : 'CLASH'}` +
      (inside(p) ? '' : ' — outside the cavity') +
      (hits.length ? ` — runs into ${hits.length} screw post(s)` : ''),
  )
}

console.log('\nNot known, so not modelled: the board\'s mounting-hole positions, which')
console.log('end its USB-C port is on, and where its U.FL connector sits. The board')
console.log('rests on ledges rather than screw bosses, so the holes are not needed;')
console.log('the USB cut-out is at x = 0 and the antenna hole at the far end.')

if (bad || clash) {
  if (bad) console.error('\nSome surface is not closed — do not print this.')
  if (clash) console.error('\nSomething does not fit where it has been put.')
  process.exitCode = 1
}
