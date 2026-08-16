import { BRAND } from '../config'
import { cx } from '../utils'
import { isLive } from '../dataSource'
import { Logo, IconGrid, IconMapPin, IconBell, IconTruck, IconPause, IconPlay, IconClipboard } from '../icons'

const NAV = [
  { id: 'dashboard', label: 'Dashboard', Icon: IconGrid },
  { id: 'map', label: 'Map', Icon: IconMapPin },
  { id: 'alerts', label: 'Alerts', Icon: IconBell },
  { id: 'route', label: 'Route', Icon: IconTruck },
]

export default function Sidebar({ view, onNavigate, alertCount, paused, onTogglePaused, onOpenWorklist }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">
          <Logo width={24} height={24} />
        </span>
        <span className="brand-text">
          <strong>{BRAND.name}</strong>
          <small>{BRAND.tagline}</small>
        </span>
      </div>

      <nav className="nav">
        {NAV.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={cx('nav-item', view === id && 'nav-item--active')}
            onClick={() => onNavigate(id)}
            title={label}
          >
            <Icon />
            <span className="nav-label">{label}</span>
            {id === 'alerts' && alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-foot">
        <button className="nav-item" onClick={onOpenWorklist} title="Crew worklist (mobile view)">
          <IconClipboard />
          <span className="nav-label">Crew worklist</span>
        </button>
        {!isLive && (
          <button className="sim-toggle" onClick={onTogglePaused} title={paused ? 'Resume simulation' : 'Pause simulation'}>
            {paused ? <IconPlay width={14} height={14} /> : <IconPause width={14} height={14} />}
            <span className="nav-label">{paused ? 'Resume sim' : 'Pause sim'}</span>
          </button>
        )}
        <div className="sim-note">
          <span className={cx('pulse-dot', !isLive && paused && 'pulse-dot--paused')} />
          <span className="nav-label">{isLive ? 'Live · real sensor feed' : 'Demo mode · simulated sensors'}</span>
        </div>
      </div>
    </aside>
  )
}
