import { useState } from 'react'
import { IconX, IconPlus } from '../icons'

const TYPES = ['Public bin', 'Dumpster', 'Roll-off container']

export default function AddBinModal({ onClose, onAdd }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [type, setType] = useState(TYPES[0])
  // pre-fill with a plausible downtown Toronto location; editable
  const [lat, setLat] = useState(() => (43.652 + (Math.random() - 0.5) * 0.018).toFixed(4))
  const [lng, setLng] = useState(() => (-79.385 + (Math.random() - 0.5) * 0.026).toFixed(4))

  const submit = (e) => {
    e.preventDefault()
    if (!name.trim()) return
    const parsedLat = parseFloat(lat)
    const parsedLng = parseFloat(lng)
    onAdd({
      name: name.trim(),
      address: address.trim() || '—',
      type,
      // fall back to undefined (so the simulator picks a default) rather than
      // NaN — a cleared/invalid field would otherwise pass `NaN ?? fallback`,
      // which keeps the NaN since NaN isn't nullish, and drop the pin off-map
      lat: Number.isFinite(parsedLat) ? parsedLat : undefined,
      lng: Number.isFinite(parsedLng) ? parsedLng : undefined,
    })
  }

  return (
    <>
      <div className="detail-overlay" onClick={onClose} />
      <div className="modal">
        <header className="modal-head">
          <h2>Add a bin</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX />
          </button>
        </header>
        <form onSubmit={submit} className="modal-form">
          <label>
            Name
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Market Square North"
              required
            />
          </label>
          <label>
            Address
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. 200 Main St"
            />
          </label>
          <label>
            Container type
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <div className="field-row">
            <label>
              Latitude
              <input type="number" step="0.0001" value={lat} onChange={(e) => setLat(e.target.value)} />
            </label>
            <label>
              Longitude
              <input type="number" step="0.0001" value={lng} onChange={(e) => setLng(e.target.value)} />
            </label>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary">
              <IconPlus width={15} height={15} /> Add bin
            </button>
          </div>
        </form>
      </div>
    </>
  )
}
