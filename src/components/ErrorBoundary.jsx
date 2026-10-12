import { Component } from 'react'
import { IconWifiOff } from '../icons'

/**
 * Catches a screen that failed to render, so one broken piece doesn't blank the
 * whole page. The likeliest cause is a part of the app that loads on demand
 * (the map) failing to download: a phone that lost signal, or a tab left open
 * across an update whose old files are gone. Reloading fixes both, so that's
 * what it offers.
 */
export default class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error) {
    console.error('[BinSight] a screen failed to load:', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    const { title = 'Something went wrong', fullPage = false } = this.props
    const card = (
      <div className={fullPage ? 'fleet-empty login-card' : 'fleet-empty'} role="alert">
        <span className="fleet-empty-badge fleet-empty-badge--off">
          <IconWifiOff width={26} height={26} />
        </span>
        <h2>{title}</h2>
        <p className="fleet-empty-lead">
          Part of BinSight didn't load. This usually means the connection dropped, or BinSight was
          just updated. Reloading the page fixes both.
        </p>
        <div className="fleet-empty-actions">
          <button className="btn btn--primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    )
    return fullPage ? <div className="login-screen">{card}</div> : card
  }
}
