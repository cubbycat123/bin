import { cx } from '../utils'

const STATUS_LABELS = {
  ok: 'OK',
  warning: 'Warning',
  full: 'Full',
  offline: 'Offline',
}

export function StatusPill({ status }) {
  return (
    <span className={cx('pill', `pill--${status}`)}>
      <span className="pill-dot" />
      {STATUS_LABELS[status]}
    </span>
  )
}

/**
 * Shown above any list of bins while the live feed is down. The bins on screen
 * are whatever arrived last; without this, a crew could work from a list that
 * stopped updating an hour ago and nothing would look different.
 */
export function FeedBanner({ since }) {
  const at = since ? new Date(since).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : null
  return (
    <div className="feed-banner" role="status">
      {/* No full stop straight after the time: some locales write "9:18 p.m." */}
      <strong>Live updates stopped{at ? ` at ${at}` : ''}</strong> — fill levels may be out of date.
      Reconnecting automatically…
    </div>
  )
}

export function FillBar({ value, status, big }) {
  const pct = Math.round(value)
  return (
    <div className={cx('fillbar', big && 'fillbar--big')}>
      <span className="fillbar-num">{pct}%</span>
      <div
        className="fillbar-track"
        role="progressbar"
        aria-label="Bin fill level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className={cx('fillbar-fill', `bg--${status}`)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
    </div>
  )
}
