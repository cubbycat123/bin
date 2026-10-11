import { useState } from 'react'
import { StatusPill, FillBar } from './bits'
import { IconBattery, IconClock } from '../icons'
import { timeAgo, cx } from '../utils'
import { useNow } from '../hooks'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'ok', label: 'OK' },
  { id: 'warning', label: 'Warning' },
  { id: 'full', label: 'Full' },
  { id: 'offline', label: 'Offline' },
]

const SORTS = {
  fill: (a, b) => b.fillPercentage - a.fillPercentage,
  name: (a, b) => a.name.localeCompare(b.name),
  updated: (a, b) => b.lastUpdated - a.lastUpdated,
}

function BinCard({ bin, now, onClick }) {
  return (
    <button className="bin-card" onClick={onClick}>
      <div className="bin-card-top">
        <div className="bin-card-id">
          <span className="bin-name">{bin.name}{bin.simulated && <span className="demo-label"> · Demo</span>}</span>
          <span className="bin-address">{bin.address}</span>
        </div>
        <StatusPill status={bin.status} />
      </div>
      <FillBar value={bin.fillPercentage} status={bin.status} />
      <div className="bin-card-meta">
        <span className="meta-item">
          <IconBattery level={bin.batteryPercentage} width={17} height={17} />
          {Math.round(bin.batteryPercentage)}%
        </span>
        <span className="meta-item">
          <IconClock width={13} height={13} />
          {timeAgo(bin.lastUpdated, now)}
        </span>
        <span className="type-tag">{bin.type}</span>
      </div>
    </button>
  )
}

export default function Dashboard({ bins, onSelect }) {
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('fill')
  // One clock for every card, rather than a timer per card.
  const now = useNow()

  const counts = Object.fromEntries(
    FILTERS.map((f) => [f.id, f.id === 'all' ? bins.length : bins.filter((b) => b.status === f.id).length]),
  )
  const shown = bins
    .filter((b) => filter === 'all' || b.status === filter)
    .sort(SORTS[sort])

  return (
    <div className="dashboard">
      <div className="toolbar">
        <div className="chips">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={cx('chip', filter === f.id && 'chip--active', `chip--${f.id}`)}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span className="chip-count">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <label className="sort-control">
          Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="fill">Fill level</option>
            <option value="name">Name</option>
            <option value="updated">Last updated</option>
          </select>
        </label>
      </div>

      {/* The zero-bins case never reaches here — App swaps in EmptyFleet
          before rendering any view — so this only ever means "the filter
          excluded everything". */}
      {shown.length === 0 ? (
        <div className="empty-state">No bins match this filter.</div>
      ) : (
        <div className="bin-grid">
          {shown.map((bin) => (
            <BinCard key={bin.id} bin={bin} now={now} onClick={() => onSelect(bin.id)} />
          ))}
        </div>
      )}
    </div>
  )
}
