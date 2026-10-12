export const HOUR = 60 * 60 * 1000
export const DAY = 24 * HOUR

export function timeAgo(ts, now = Date.now()) {
  const diff = Math.max(0, now - ts)
  if (diff < 60 * 1000) return 'just now'
  const min = Math.floor(diff / (60 * 1000))
  if (min < 60) return `${min} min ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} hr ago`
  const d = Math.floor(hr / 24)
  return d === 1 ? '1 day ago' : `${d} days ago`
}

export function formatDateShort(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatDateTime(ts) {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function haversineKm(a, b) {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/** Greedy nearest-neighbour ordering, starting from `origin`. */
export function nearestNeighbourOrder(stops, origin) {
  const remaining = [...stops]
  const ordered = []
  let current = origin
  while (remaining.length) {
    let bestIdx = 0
    let bestDist = Infinity
    remaining.forEach((s, i) => {
      const d = haversineKm(current, s)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    })
    const next = remaining.splice(bestIdx, 1)[0]
    ordered.push(next)
    current = next
  }
  return ordered
}

function csvField(value) {
  const s = String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((r) => r.map(csvField).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Not straight away: some browsers (Safari, older Firefox) start reading the
  // file only after click() returns, and a revoked link downloads nothing.
  setTimeout(() => URL.revokeObjectURL(url), 10 * 1000)
}

export function cx(...parts) {
  return parts.filter(Boolean).join(' ')
}

/**
 * Read a design token from src/index.css.
 *
 * Charts are drawn by a library that wants literal colour strings, not
 * classes. Reading the custom property keeps the palette defined in exactly
 * one place, so a chart series for a "full" bin is the same red as its badge
 * and can never drift from it.
 */
export function cssVar(name, fallback = '') {
  if (typeof window === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

/** The status palette, resolved to literal colours for chart libraries. */
export function statusColor(status) {
  return cssVar(
    { ok: '--ok', warning: '--warn', full: '--full', offline: '--off' }[status] ?? '--off',
  )
}
