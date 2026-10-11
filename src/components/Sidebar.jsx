import { BRAND } from '../config'
import { cx } from '../utils'
import { Logo, IconGrid, IconMapPin, IconBell, IconTruck, IconClipboard, IconX } from '../icons'
import { dataSource } from '../dataSource'
import { IS_DEMO } from '../demo/isDemo'

const NAV = [
  { id: 'dashboard', label: 'Dashboard', Icon: IconGrid },
  { id: 'map', label: 'Map', Icon: IconMapPin },
  { id: 'alerts', label: 'Alerts', Icon: IconBell },
  { id: 'route', label: 'Route', Icon: IconTruck },
]

// The dot at the bottom reports the WebSocket, not a mood: green and pulsing
// only while readings can actually reach this tab. A dashboard that looks
// alive while its feed is down is worse than one that admits it.
const CONNECTION = {
  connecting: { label: 'Connecting to sensor feed…', modifier: 'idle' },
  live: { label: IS_DEMO ? 'Live · simulated sensors' : 'Live · sensor feed connected', modifier: null },
  offline: { label: 'Feed disconnected · retrying', modifier: 'down' },
}
const LOG_OUT = IS_DEMO ? 'Exit demo' : 'Log out'

export default function Sidebar({ view, onNavigate, alertCount, connection, onOpenWorklist, onLogout }) {
  const feed = CONNECTION[connection] ?? CONNECTION.connecting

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
            aria-current={view === id ? 'page' : undefined}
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
        <div className="sim-note" title={feed.label}>
          <span className={cx('pulse-dot', feed.modifier && `pulse-dot--${feed.modifier}`)} />
          <span className="nav-label">{feed.label}</span>
        </div>
        <button className="nav-item nav-item--logout" onClick={onLogout ?? (() => dataSource.logout())} title={LOG_OUT}>
          <IconX />
          <span className="nav-label">{LOG_OUT}</span>
        </button>
      </div>
    </aside>
  )
}
