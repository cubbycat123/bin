// "The problem" section: one bin over four weeks, emptied two ways. Rendered
// into the page at build time (see vite.config.js), so the counts printed
// under each calendar are counted from the same days the calendar shows.
//
// It's an illustration, and the page says so: the daily amounts are made up,
// with a busy weekend in week two.

import { COLLECTION_THRESHOLD, FULL_THRESHOLD } from '../../src/config.js'

// How much the bin fills each day, in % of its capacity (Monday first).
const ADDS = [
  12, 15, 10, 14, 18, 9, 6,
  11, 13, 12, 16, 20, 55, 50,
  10, 12, 9, 14, 15, 7, 6,
  13, 16, 12, 15, 19, 8, 6,
]
const START = 22 // how full it is on the first morning
// The app's own thresholds: on the crew's list at 50%, full above 85%.
const LIST_AT = COLLECTION_THRESHOLD
const FULL_ABOVE = FULL_THRESHOLD
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const POLICIES = {
  // A round every Monday, Wednesday and Friday morning, full or not.
  fixed: (day) => [0, 2, 4].includes(day % 7),
  // Emptied the morning after its reading puts it on the crew's list.
  sensor: (day, lastReading) => lastReading >= LIST_AT,
}

function run(policy) {
  let fill = START
  return ADDS.map((add, day) => {
    const pickup = policy(day, fill)
    const atPickup = pickup ? fill : null
    if (pickup) fill = 0
    const overflow = fill + add > 100
    fill = Math.min(100, fill + add)
    return { day, pickup, atPickup, end: fill, overflow }
  })
}

function summary(days) {
  const pickups = days.filter((d) => d.pickup)
  const average = Math.round(pickups.reduce((sum, d) => sum + d.atPickup, 0) / pickups.length)
  const overflows = days.filter((d) => d.overflow).length
  return { pickups: pickups.length, average, overflows }
}

function cell(d) {
  const parts = [`${WEEKDAYS[d.day % 7]} ${d.day + 1}`]
  if (d.pickup) parts.push(`emptied at ${d.atPickup}% full`)
  if (d.overflow) parts.push('overflowed')
  parts.push(`${d.end}% full by evening`)
  // The bar takes the colour the dashboard would give that reading.
  const level = d.end > FULL_ABOVE ? 'full' : d.end >= LIST_AT ? 'warning' : 'ok'
  const cls = ['cal-day', `lvl-${level}`, d.pickup && 'is-pickup', d.overflow && 'is-over'].filter(Boolean).join(' ')
  return (
    `<li class="${cls}" style="--f:${(d.end / 100).toFixed(2)};--d:${d.day}" aria-label="${parts.join(', ')}">` +
    `<span class="cal-n">${d.day + 1}</span>` +
    (d.pickup ? `<span class="cal-p">${d.atPickup}%</span>` : '') +
    (d.overflow ? '<span class="cal-o">Over</span>' : '') +
    '<span class="cal-bar"></span></li>'
  )
}

/** { fixed, sensor } — each { html, pickups, average, overflows } */
export function calendars() {
  const out = {}
  for (const [name, policy] of Object.entries(POLICIES)) {
    const days = run(policy)
    out[name] = { html: days.map(cell).join(''), ...summary(days) }
  }
  return out
}
