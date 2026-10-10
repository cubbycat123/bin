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
