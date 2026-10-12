// The hero's collection board: the demo fleet as a table, fullest first.
//
// Rendered twice from this one file: at build time (vite.config.js), so the
// page arrives with the demo's bins already on it and reads fine without
// JavaScript; then in the browser, where it joins the demo's simulation and
// updates as the simulated sensors report. Plain strings, no DOM, so it runs
// in Node too.

const SEGMENTS = 10
const LABEL = { ok: 'OK', warning: 'Warning', full: 'Full', offline: 'No signal' }

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export function timeAgo(ts, now) {
  const minutes = Math.floor(Math.max(0, now - ts) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`
}

/** Fullest first; sensors that stopped reporting go last (their number may be stale). */
export function order(bins) {
  return [...bins].sort(
    (a, b) => (a.status === 'offline') - (b.status === 'offline') || b.fillPercentage - a.fillPercentage,
  )
}

export function rowHtml(bin, position, now) {
  const offline = bin.status === 'offline'
  const fill = Math.round(bin.fillPercentage)
  // A ten-step gauge, like a meter: 91% lights nine.
  const lit = offline ? 0 : Math.min(SEGMENTS, Math.round(fill / 10))
  const gauge = Array.from({ length: SEGMENTS }, (_, i) => (i < lit ? '<i class="on"></i>' : '<i></i>')).join('')
  const zone = String(bin.address ?? '').split(' · ')[0]
  return (
    `<tr data-id="${escape(bin.id)}" class="is-${bin.status}">` +
    `<td class="b-n">${String(position).padStart(2, '0')}</td>` +
    `<th class="b-name" scope="row">${escape(bin.name)}<small>${escape(zone)}</small></th>` +
    `<td class="b-fill"><span class="gauge" aria-hidden="true">${gauge}</span>` +
    `<span class="b-pct">${offline ? '—' : `${fill}%`}</span></td>` +
    `<td class="b-status">${LABEL[bin.status] ?? bin.status}</td>` +
    `<td class="b-seen">${timeAgo(bin.lastUpdated, now)}</td>` +
    '</tr>'
  )
}

/** On the crew's list: reporting, and at least half full (src/status.js). */
export const needsEmptying = (bin) => bin.status !== 'offline' && bin.fillPercentage >= 50

/** The fleet as a dot grid: one column per bin, fullest on the left, and a
 * lit dot for every tenth of the bin that's full. A sensor that's gone quiet
 * is a column of hollow dots. */
export function matrixHtml(bins) {
  return order(bins)
    .map((bin) => {
      const offline = bin.status === 'offline'
      const lit = offline ? 0 : Math.min(SEGMENTS, Math.round(bin.fillPercentage / 10))
      const dots = Array.from({ length: SEGMENTS }, (_, i) => (SEGMENTS - i <= lit ? '<i class="on"></i>' : '<i></i>')).join('')
      const label = `${bin.name}: ${offline ? 'no signal' : `${Math.round(bin.fillPercentage)}%`}`
      return `<span class="col is-${bin.status}" title="${escape(label)}">${dots}</span>`
    })
    .join('')
}

/** How many bins the hero has room for: the fullest ones. */
export const BOARD_ROWS = 8

/** The board's rows: the BOARD_ROWS fullest bins, in board order. */
export function rowsHtml(bins, now) {
  return order(bins)
    .slice(0, BOARD_ROWS)
    .map((bin, i) => rowHtml(bin, i + 1, now))
    .join('')
}
