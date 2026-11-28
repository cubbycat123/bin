import { useState } from 'react'
import { IconX } from '../icons'
import { useDialog } from '../hooks'
import { IS_DEMO } from '../demo/isDemo'

// The website's demo runs in the browser, sped up, and keeps nothing.
const COPY = IS_DEMO
  ? {
      pace: 'Their fill levels update every few seconds.',
      where: 'Demo bins are labelled and placed around the demo site. They disappear when you press Reset or leave the demo.',
    }
  : {
      pace: 'Their fill levels update automatically every minute while the app is running.',
      where: 'Demo bins are labelled and placed around the Yorkdale area. They stay saved when you restart the app.',
    }

export default function SimulateModal({ onClose, onCreate }) {
  const [count, setCount] = useState('10')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const dialogRef = useDialog(onClose)

  const submit = (event) => {
    event.preventDefault()
    if (saving) return
    const amount = String(count).trim() === '' ? NaN : Number(count)
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
      setError('Choose a whole number from 1 to 50.')
      return
    }
    setError(null)
    setSaving(true)
    Promise.resolve(onCreate(amount)).catch((err) => {
      setError(err.message)
      setSaving(false)
    })
  }

  return (
    <>
      <div className="detail-overlay" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="simulate-title" tabIndex={-1} ref={dialogRef}>
        <header className="modal-head">
          <h2 id="simulate-title">Simulate bins</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><IconX /></button>
        </header>
        {/* noValidate: the message below says what's wrong, the same way in
            every browser, instead of each browser's own pop-up bubble. */}
        <form className="modal-form" onSubmit={submit} noValidate>
          <p>Choose how many demo bins to add. {COPY.pace}</p>
          <label>
            Number of bins
            <input autoFocus type="number" inputMode="numeric" min="1" max="50" step="1" required value={count}
              aria-invalid={error ? true : undefined} aria-describedby={error ? 'simulate-error' : undefined}
              onChange={(event) => setCount(event.target.value)} />
          </label>
          <p>{COPY.where}</p>
          {error && <p className="modal-error" role="alert" id="simulate-error">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? 'Creating…' : 'Create simulations'}
            </button>
          </div>
        </form>
      </div>
    </>
  )
}
