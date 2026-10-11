import { useState } from 'react'
import { dataSource } from '../dataSource'
import './demo.css'

// Inside the website's own frames the page around it already says it's a
// demo; full screen, this bar does.
const embedded = window.self !== window.top
document.documentElement.classList.add(embedded ? 'demo-embedded' : 'has-demo-bar')

export default function DemoBar() {
  const [resetting, setResetting] = useState(false)
  if (embedded) return null

  const reset = () => {
    setResetting(true)
    dataSource.reset().finally(() => setResetting(false))
  }

  return (
    <div className="demo-bar" role="note">
      <span className="demo-bar-tag">
        <span className="demo-bar-dot" aria-hidden="true" />
        Live demo
      </span>
      <span className="demo-bar-text">Simulated bins, sped up. Nothing you do here is saved.</span>
      <span className="demo-bar-actions">
        <button type="button" onClick={reset} disabled={resetting}>
          Reset
        </button>
        <a href="/">Back to site</a>
        <a className="demo-bar-cta" href="/#pilot">
          Request a pilot
        </a>
      </span>
    </div>
  )
}
