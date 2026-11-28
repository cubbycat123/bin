// "A day on the route": one simulated day on the demo site, run by the scroll.
//
// A pure function of the time of day: where the truck is, how full each bin is,
// which pickups have happened. motion.js turns the scroll position into a time
// (07:00 at the top of the scene, 16:00 at the bottom), so scrolling back up
// runs the day backwards: the truck reverses, emptied bins fill back up.
//
// Rendered twice from this one file, like board.js: at build time
// (vite.config.js) as the scene's starting picture, so it reads without
// JavaScript; then in the browser, for every frame of the scroll.

export const DAY_START = 7 * 60 // 07:00, in minutes
export const DAY_END = 16 * 60
const DEPART = 7 * 60 + 30
const BACK = 15 * 60 + 30
const DWELL = 12 // minutes at each bin

// The truck's route on the map (viewBox 900 x 440), along the streets, from
// the depot and back. Stops are where it empties a bin.
const R = [
  [60, 380], [150, 380], 'S1', [150, 250], 'S2', [330, 250], [330, 120], 'S3', [520, 120], 'S4',
  [700, 120], 'S5', [700, 250], 'S6', [520, 250], [520, 380], 'S7', 'S8', [60, 380],
]

// The demo site's bins (the same names as the demo), where they stand, how
// full at 07:00, and how fast they fill (% per hour). `side` puts the drawing
// beside the street rather than on it.
export const STOPS = {
  S1: { name: 'Food court east', at: [150, 312], start: 72, rate: 9, side: 'right' },
  S2: { name: 'Cafeteria patio', at: [245, 250], start: 64, rate: 8, side: 'above' },
  S3: { name: 'Main entrance', at: [425, 120], start: 58, rate: 6, side: 'above' },
  S4: { name: 'Transit stop', at: [612, 120], start: 49, rate: 7, side: 'above' },
  S5: { name: 'Residence A', at: [700, 188], start: 52, rate: 5, side: 'right' },
  S6: { name: 'Food court west', at: [610, 250], start: 47, rate: 8, side: 'below' },
  S7: { name: 'Loading dock', at: [430, 380], start: 38, rate: 7, side: 'above' },
  S8: { name: 'Sports field', at: [260, 380], start: 30, rate: 6, side: 'above' },
}
const ORDER = R.filter((p) => typeof p === 'string')

export const ROUTE_POINTS = R.map((p) => (typeof p === 'string' ? STOPS[p].at : p))
export const ROUTE_D = `M${ROUTE_POINTS.map(([x, y]) => `${x} ${y}`).join('L')}`

// Distance along the route to each point, and to each stop.
const along = [0]
for (let i = 1; i < ROUTE_POINTS.length; i++) {
  const [ax, ay] = ROUTE_POINTS[i - 1]
  const [bx, by] = ROUTE_POINTS[i]
  along.push(along[i - 1] + Math.hypot(bx - ax, by - ay))
}
export const ROUTE_LENGTH = along[along.length - 1]
const stopDistance = Object.fromEntries(ORDER.map((id) => [id, along[R.indexOf(id)]]))

// The schedule: driving at one speed, a fixed stop at each bin, back at the
// depot by 15:30. keys: [time, distance] the truck passes through.
const speed = ROUTE_LENGTH / (BACK - DEPART - DWELL * ORDER.length)
const KEYS = [[DAY_START, 0], [DEPART, 0]]
export const PICKUPS = []
{
  let t = DEPART
  let d = 0
  for (const id of ORDER) {
    t += (stopDistance[id] - d) / speed
    d = stopDistance[id]
    KEYS.push([t, d])
    PICKUPS.push({ id, time: t })
    t += DWELL
    KEYS.push([t, d])
  }
  KEYS.push([BACK, ROUTE_LENGTH], [DAY_END, ROUTE_LENGTH])
}
for (const p of PICKUPS) p.fill = Math.round(fillBefore(p.id, p.time))

// Gentle start and stop between bins, not a robot's constant speed.
const smooth = (x) => x * x * (3 - 2 * x)

/** How far along the route the truck is (0..1) at minute `t`. */
export function truckProgress(t) {
  for (let i = 1; i < KEYS.length; i++) {
    const [t0, d0] = KEYS[i - 1]
    const [t1, d1] = KEYS[i]
    if (t <= t1) return (d0 + (d1 - d0) * smooth(Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1))))) / ROUTE_LENGTH
  }
  return 1
}

function fillBefore(id, t) {
  const s = STOPS[id]
  return Math.min(100, s.start + (s.rate * (t - DAY_START)) / 60)
}

/** How full a bin is at minute `t`: rising, emptied when the truck stops, rising again slower. */
export function fillAt(id, t) {
  const pickup = PICKUPS.find((p) => p.id === id)
  if (t < pickup.time) return fillBefore(id, t)
  // Emptied over the first two minutes of the stop.
  const emptied = Math.min(1, (t - pickup.time) / 2)
  const after = 2 + (STOPS[id].rate * 0.5 * Math.max(0, t - pickup.time - 2)) / 60
  return pickup.fill + (after - pickup.fill) * emptied
}

export const level = (fill) => (fill > 85 ? 'full' : fill >= 50 ? 'warning' : 'ok')

export const clock = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`

// The drawing of one bin: its shell is 18 x 26, the fill grows from the bottom.
export const BIN_FILL_HEIGHT = 22
const OFFSET = { right: [16, -14], above: [-9, -44], below: [-9, 18] }

function binHtml(id, t) {
  const s = STOPS[id]
  const [dx, dy] = OFFSET[s.side]
  const x = s.at[0] + dx
  const y = s.at[1] + dy
  const fill = fillAt(id, t)
  const h = (BIN_FILL_HEIGHT * fill) / 100
  const labelX = s.side === 'right' ? 26 : 9
  const anchor = s.side === 'right' ? 'start' : 'middle'
  const labelY = s.side === 'below' ? 44 : s.side === 'right' ? 14 : -8
  return (
    `<g class="day-bin is-${level(fill)}" data-day-bin="${id}" transform="translate(${x} ${y})">` +
    `<rect class="day-bin-shell" width="18" height="26" rx="3"/>` +
    `<rect class="day-bin-fill" x="2" y="${(2 + BIN_FILL_HEIGHT - h).toFixed(1)}" width="14" height="${h.toFixed(1)}" rx="1.5"/>` +
    `<rect class="day-bin-lid" x="-2" y="-3" width="22" height="3" rx="1.5"/>` +
    `<text class="day-bin-name" x="${labelX}" y="${labelY}" text-anchor="${anchor}">${s.name} <tspan class="day-bin-pct">${Math.round(fill)}%</tspan></text>` +
    `</g>`
  )
}

// A small truck, facing right, centred on (0, 0).
export const TRUCK_SVG =
  '<g class="day-truck-art">' +
  '<rect x="-22" y="-10" width="28" height="18" rx="3" class="t-body"/>' +
  '<path d="M6 -6h9l7 7v7H6z" class="t-cab"/>' +
  '<path d="M9 -3h5l5 5H9z" class="t-glass"/>' +
  '<circle cx="-13" cy="9" r="4.5" class="t-wheel"/><circle cx="14" cy="9" r="4.5" class="t-wheel"/>' +
  '</g>'

const STREETS = ['M30 380H870', 'M30 250H870', 'M30 120H870', 'M150 60V420', 'M330 60V420', 'M520 60V420', 'M700 60V420']

/** The whole scene at minute `t` (the build draws it at 07:00). */
export function dayHtml(t = DAY_START) {
  return (
    `<g class="day-streets">${STREETS.map((d) => `<path d="${d}"/>`).join('')}</g>` +
    `<path class="day-route" d="${ROUTE_D}"/>` +
    `<path class="day-route-done" data-day-trail d="${ROUTE_D}"/>` +
    `<g class="day-depot" transform="translate(60 380)"><rect x="-26" y="-50" width="52" height="34" rx="4"/><text x="0" y="-28" text-anchor="middle">Depot</text></g>` +
    ORDER.map((id) => binHtml(id, t)).join('') +
    `<g class="day-truck" data-day-truck transform="translate(60 380)">${TRUCK_SVG}</g>`
  )
}
