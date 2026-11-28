import { StatusPill } from './bits'
import { IconTruck } from '../icons'
import { COLLECTION_THRESHOLD, DEPOT } from '../config'
import { needsCollection } from '../status'
import { nearestNeighbourOrder, haversineKm, cx } from '../utils'
import { Link, navigate, withQuery } from '../router'
import { binPath } from '../pages'

export default function RoutePanel({ bins, query }) {
  // In the address (/route?order=distance), so it survives a visit to a stop's
  // page and back.
  const mode = query.get('order') === 'distance' ? 'distance' : 'fill'
  const setMode = (next) =>
    navigate(withQuery('/route', { order: next === 'fill' ? null : next }), { replace: true })

  const stops = bins.filter(needsCollection)
  const ordered =
    mode === 'fill'
      ? [...stops].sort((a, b) => b.fillPercentage - a.fillPercentage)
      : nearestNeighbourOrder(stops, DEPOT)

  const legs = []
  let totalKm = 0
  let prev = DEPOT
  for (const bin of ordered) {
    const km = haversineKm(prev, bin)
    legs.push(km)
    totalKm += km
    prev = bin
  }

  const estLiters = ordered.reduce(
    (sum, b) => sum + Math.round((b.fillPercentage / 100) * b.capacityLiters),
    0,
  )

  return (
    <div className="route">
      <div className="route-header">
        <div className="route-summary">
          <IconTruck width={20} height={20} />
          <span>
            <strong>
              {ordered.length} stop{ordered.length === 1 ? '' : 's'}
            </strong>{' '}
            · {totalKm.toFixed(1)} km from {DEPOT.name} ·
            est. {estLiters.toLocaleString()} L collected
          </span>
        </div>
        <div className="seg-control" role="group" aria-label="Order stops by">
          <button className={cx('seg', mode === 'fill' && 'seg--active')} aria-pressed={mode === 'fill'} onClick={() => setMode('fill')}>
            Fullest first
          </button>
          <button
            className={cx('seg', mode === 'distance' && 'seg--active')}
            aria-pressed={mode === 'distance'}
            onClick={() => setMode('distance')}
          >
            Shortest path
          </button>
        </div>
      </div>

      {ordered.length === 0 ? (
        <div className="empty-state">No bins at {COLLECTION_THRESHOLD}% or above — no pickups needed today.</div>
      ) : (
        <ol className="route-list">
          {ordered.map((bin, i) => (
            <li key={bin.id}>
              <Link className="route-stop" to={binPath(bin.id)}>
                <span className={cx('stop-num', `bg--${bin.status}`)}>{i + 1}</span>
                <span className="stop-info">
                  <span className="bin-name">
                    {bin.name}
                    {bin.simulated && <span className="demo-label"> · Demo</span>}
                  </span>
                  <span className="bin-address">
                    {bin.address} · {legs[i].toFixed(1)} km leg
                  </span>
                </span>
                <span className="stop-fill">
                  <strong>{Math.round(bin.fillPercentage)}%</strong>
                  <small>{Math.round((bin.fillPercentage / 100) * bin.capacityLiters).toLocaleString()} L</small>
                </span>
                <StatusPill status={bin.status} />
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
