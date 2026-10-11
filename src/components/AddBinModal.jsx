import { useState } from 'react'
import { IconX, IconPlus } from '../icons'
import { useDialog } from '../hooks'

const TYPES = ['Public bin', 'Dumpster', 'Roll-off container']
const NETWORKS = ['LoRaWAN', 'NB-IoT']

/**
 * Provisioning form. This registers a *device*, not just a map pin: the sensor
 * ID entered here is the key the backend routes incoming uplinks by, so it has
 * to match what the sensor actually transmits or its readings land nowhere.
 */
export default function AddBinModal({ onClose, onAdd }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [type, setType] = useState(TYPES[0])
  const [deviceId, setDeviceId] = useState('')
  const [network, setNetwork] = useState(NETWORKS[0])
  // Left empty on purpose. A guessed default would put the bin's pin
  // somewhere it isn't, and a crew would drive to it.
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const dialogRef = useDialog(onClose)

  const submit = (e) => {
    e.preventDefault()
    if (!name.trim() || saving) return

    const parsedLat = parseFloat(lat)
    const parsedLng = parseFloat(lng)
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setError('Enter the latitude and longitude of the bin as numbers.')
      return
    }
    if (Math.abs(parsedLat) > 90 || Math.abs(parsedLng) > 180) {
      setError('Latitude must be between -90 and 90, and longitude between -180 and 180.')
      return
    }

    setError(null)
    setSaving(true)
    // Registering hits the backend, so it can genuinely fail — most often
    // because the sensor ID is already assigned to another bin.
    Promise.resolve(
      onAdd({
        name: name.trim(),
        address: address.trim() || '—',
        type,
        deviceId: deviceId.trim() || undefined,
        network,
        lat: parsedLat,
        lng: parsedLng,
      }),
    ).catch((err) => {
      setError(err.message)
      setSaving(false)
    })
  }

  return (
    <>
      <div className="detail-overlay" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="add-bin-title" tabIndex={-1} ref={dialogRef}>
        <header className="modal-head">
          <h2 id="add-bin-title">Register a bin</h2>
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
              maxLength={100}
              required
            />
          </label>
          <label>
            Address
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. 200 Main St"
              maxLength={200}
            />
          </label>
          <label>
            Sensor ID
            <input
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              placeholder="e.g. SN-2601 — the serial the device reports with"
              maxLength={128}
            />
          </label>
          <div className="field-row">
            <label>
              Container type
              <select value={type} onChange={(e) => setType(e.target.value)}>
                {TYPES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Network
              <select value={network} onChange={(e) => setNetwork(e.target.value)}>
                {NETWORKS.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="field-row">
            <label>
              Latitude
              <input
                type="number"
                step="any"
                min={-90}
                max={90}
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="e.g. 43.7254"
                required
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                step="any"
                min={-180}
                max={180}
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                placeholder="e.g. -79.4522"
                required
              />
            </label>
          </div>

          {error && (
            <p className="modal-error" role="alert">
              {error}
            </p>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              <IconPlus width={15} height={15} /> {saving ? 'Registering…' : 'Register bin'}
            </button>
          </div>
        </form>
      </div>
    </>
  )
}
