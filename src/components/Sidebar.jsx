import { BRAND } from '../config'
import { cx } from '../utils'
import { Logo, IconGrid, IconMapPin, IconBell, IconTruck, IconClipboard, IconX } from '../icons'
import { dataSource } from '../dataSource'
import { IS_DEMO } from '../demo/isDemo'
import { Link } from '../router'

// Each one is its own page, with its own address (see src/router.jsx).
const NAV = [
  { page: 'dashboard', to: '/', label: 'Dashboard', Icon: IconGrid },
  { page: 'map', to: '/map', label: 'Map', Icon: IconMapPin },
  { page: 'alerts', to: '/alerts', label: 'Alerts', Icon: IconBell },
  { page: 'route', to: '/route', label: 'Route', Icon: IconTruck },
]

// The dot at the bottom reports the live feed, not a mood: green only while
// readings can actually reach this tab. A dashboard that looks alive while its
// feed is down is worse than one that admits it.
const CONNECTION = {
  connecting: { label: 'Connecting to sensor feed…', modifier: 'idle' },
  live: { label: IS_DEMO ? 'Live · simulated sensors' : 'Live · sensor feed connected', modifier: null },
  offline: { label: 'Feed disconnected · retrying', modifier: 'down' },
}
// Some networks (company proxies, some hotel and school WiFi) block the live
// connection; the page then checks the server every few seconds instead.
const POLLING = { label: 'Live · checking every 15 s', modifier: null }
const LOG_OUT = IS_DEMO ? 'Exit demo' : 'Log out'

export default function Sidebar({ page, alertCount, connection, transport, user, onLogout }) {
  const feed = connection === 'live' && transport === 'polling' ? POLLING : (CONNECTION[connection] ?? CONNECTION.connecting)
  const who = user ? user.name || user.email : null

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

      <nav className="nav" aria-label="Pages">
        {NAV.map(({ page: id, to, label, Icon }) => (
          <Link
            key={id}
            to={to}
            className={cx('nav-item', page === id && 'nav-item--active')}
            title={label}
            aria-current={page === id ? 'page' : undefined}
          >
            <Icon />
            <span className="nav-label">{label}</span>
            {id === 'alerts' && alertCount > 0 && (
              <span className="nav-badge" aria-label={`${alertCount} need attention`}>
                {alertCount}
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="sidebar-foot">
        <Link className="nav-item" to="/worklist" title="Crew worklist (mobile view)">
          <IconClipboard />
          <span className="nav-label">Crew worklist</span>
        </Link>
        <div className="sim-note" title={feed.label}>
          <span className={cx('pulse-dot', feed.modifier && `pulse-dot--${feed.modifier}`)} />
          <span className="nav-label">{feed.label}</span>
        </div>
        {who && (
          <div className="signed-in" title={user.email}>
            <span className="signed-in-mark" aria-hidden="true">
              {who.trim().charAt(0).toUpperCase()}
            </span>
            <span className="nav-label">
              <span className="signed-in-label">Signed in as</span>
              <span className="signed-in-name">{who}</span>
            </span>
          </div>
        )}
        <button className="nav-item nav-item--logout" onClick={onLogout ?? (() => dataSource.logout())} title={LOG_OUT}>
          <IconX />
          <span className="nav-label">{LOG_OUT}</span>
        </button>
      </div>
    </aside>
  )
}
