import { useState } from 'react'
import { IconX } from '../icons'
import { useDialog } from '../hooks'

export default function SimulateModal({ onClose, onCreate }) {
  const [count, setCount] = useState('10')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const dialogRef = useDialog(onClose)

  const submit = (event) => {
    event.preventDefault()
    const amount = Number(count)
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
        <form className="modal-form" onSubmit={submit}>
          <p>Choose how many demo bins to add. Their fill levels update automatically every minute while the app is running.</p>
          <label>
            Number of bins
            <input autoFocus type="number" min="1" max="50" step="1" required value={count}
              onChange={(event) => setCount(event.target.value)} />
          </label>
          <p>Demo bins are labelled and placed around the Yorkdale area. They stay saved when you restart the app.</p>
          {error && <p className="modal-error" role="alert">{error}</p>}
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
