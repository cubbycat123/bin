import { IconPlus } from '../icons'
import { cx } from '../utils'
import { needsCollection } from '../status'

function Kpi({ label, value, tone }) {
  return (
    <div className={cx('kpi', tone && `kpi--${tone}`)}>
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
    </div>
  )
}

export default function Topbar({ title, subtitle, bins, onAdd, onSimulate }) {
  const online = bins.filter((b) => b.status !== 'offline')
  // Same rule as the crew worklist and the route, so this number is the length
  // of the list the crew actually sees.
  const fullCount = bins.filter(needsCollection).length
  const offlineCount = bins.length - online.length
  const avgFill = online.length
    ? Math.round(online.reduce((s, b) => s + b.fillPercentage, 0) / online.length)
    : 0

  return (
    <header className="topbar">
      <div className="topbar-title">
        <h1>{title}</h1>
        <span className="topbar-subtitle">{subtitle}</span>
      </div>
      <div className="kpis">
        <Kpi label="Bins" value={bins.length} />
        <Kpi label="Need pickup" value={fullCount} tone={fullCount > 0 ? 'full' : undefined} />
        <Kpi label="Avg fill" value={`${avgFill}%`} />
        <Kpi label="Offline" value={offlineCount} tone={offlineCount > 0 ? 'off' : undefined} />
      </div>
      <div className="topbar-actions">
        {onSimulate && (
          <button className="btn btn--ghost" onClick={onSimulate}>
            Simulate bins
          </button>
        )}
        <button className="btn btn--primary" onClick={onAdd}>
          <IconPlus width={16} height={16} />
          <span>Add bin</span>
        </button>
      </div>
    </header>
  )
}
