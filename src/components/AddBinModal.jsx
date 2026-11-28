import { useRef, useState } from 'react'
import { IconX, IconPlus } from '../icons'
import { useDialog } from '../hooks'

const TYPES = ['Public bin', 'Dumpster', 'Roll-off container']
const NETWORKS = ['LoRaWAN', 'NB-IoT']

// Same limits as the server (server/store.js), so a form that passes here
// isn't then refused there.
const MAX = { name: 100, address: 200, deviceId: 128 }
// Control characters, and the invisible "write this right-to-left" marks that
// can make a name display differently from what it is.
const HIDDEN_CHARS = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/
const ORDER = ['name', 'address', 'deviceId', 'lat', 'lng']

/** A coordinate typed into a text field: a number, or NaN. Accepts "43,72"
 * from keyboards that write the decimal point as a comma. */
function parseCoordinate(raw) {
  const text = String(raw).trim().replace(',', '.')
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN
}

/** Every problem with the form, keyed by field. Empty when it can be sent. */
function validate({ name, address, deviceId, lat, lng }) {
  const errors = {}
  if (!name.trim()) errors.name = 'Give the bin a name, e.g. where it stands.'
  else if (name.trim().length > MAX.name) errors.name = `Keep the name to ${MAX.name} characters.`
  else if (HIDDEN_CHARS.test(name)) errors.name = 'The name contains hidden characters. Retype it rather than pasting.'

  if (address.trim().length > MAX.address) errors.address = `Keep the address to ${MAX.address} characters.`
  else if (HIDDEN_CHARS.test(address)) errors.address = 'The address contains hidden characters. Retype it rather than pasting.'

  const id = deviceId.trim()
  if (id.length > MAX.deviceId) errors.deviceId = `Sensor IDs are at most ${MAX.deviceId} characters.`
  else if (/\s/.test(id) || HIDDEN_CHARS.test(id)) errors.deviceId = "Sensor IDs can't contain spaces. Check it against the label on the sensor."

  const la = parseCoordinate(lat)
  const ln = parseCoordinate(lng)
  if (String(lat).trim() === '') errors.lat = 'Enter the latitude.'
  else if (!Number.isFinite(la)) errors.lat = 'Latitude must be a number, e.g. 43.7254.'
  else if (Math.abs(la) > 90) {
    // The commonest mistake: the two pasted the wrong way round.
    errors.lat =
      Number.isFinite(ln) && Math.abs(ln) <= 90
        ? 'Latitude is between -90 and 90. Are latitude and longitude the wrong way round?'
        : 'Latitude is between -90 and 90.'
  }
  if (String(lng).trim() === '') errors.lng = 'Enter the longitude.'
  else if (!Number.isFinite(ln)) errors.lng = 'Longitude must be a number, e.g. -79.4522.'
  else if (Math.abs(ln) > 180) errors.lng = 'Longitude is between -180 and 180.'
  return { errors, lat: la, lng: ln }
}

/** Which field a server refusal is about, if it names one. */
function fieldOf(message) {
  if (/device|sensor/i.test(message)) return 'deviceId'
  const match = /^(name|address|lat|lng)\b/.exec(message)
  return match ? match[1] : null
}

/**
 * Provisioning form. This registers a *device*, not just a map pin: the sensor
 * ID entered here is the key the backend routes incoming uplinks by, so it has
 * to match what the sensor actually transmits or its readings land nowhere.
 *
 * Checked here field by field, with the reason under the field and focus on
 * the first one to fix, rather than with the browser's own pop-up bubbles
 * (worded differently in every browser, and missing in some). The server
 * checks everything again.
 */
export default function AddBinModal({ onClose, onAdd }) {
  const [fields, setFields] = useState({ name: '', address: '', deviceId: '', lat: '', lng: '' })
  const [type, setType] = useState(TYPES[0])
  const [network, setNetwork] = useState(NETWORKS[0])
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [saving, setSaving] = useState(false)
  const dialogRef = useDialog(onClose)
  const refs = useRef({})

  const set = (key) => (e) => {
    const value = e.target.value
    setFields((f) => ({ ...f, [key]: value }))
    // A fixed field stops saying it's wrong as soon as it's changed.
    if (errors[key]) setErrors(({ [key]: _, ...rest }) => rest)
  }

  const focusFirst = (problems) => {
    const first = ORDER.find((key) => problems[key])
    if (first) refs.current[first]?.focus()
  }

  const submit = (e) => {
    e.preventDefault()
    if (saving) return

    const checked = validate(fields)
    setErrors(checked.errors)
    setFormError(null)
    if (Object.keys(checked.errors).length > 0) {
      focusFirst(checked.errors)
      return
    }

    setSaving(true)
    // Registering hits the backend, so it can genuinely fail — most often
    // because the sensor ID is already assigned to another bin.
    Promise.resolve(
      onAdd({
        name: fields.name.trim(),
        address: fields.address.trim() || '—',
        type,
        deviceId: fields.deviceId.trim() || undefined,
        network,
        lat: checked.lat,
        lng: checked.lng,
      }),
    ).catch((err) => {
      const field = fieldOf(err.message)
      if (field) {
        setErrors({ [field]: err.message })
        focusFirst({ [field]: true })
      } else {
        setFormError(err.message)
      }
      setSaving(false)
    })
  }

  // "43.7254, -79.4522" is what a map app copies. Pasted into either
  // coordinate field, it fills both instead of failing as one bad number.
  const pastePair = (e) => {
    const match = /^\s*\(?\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*\)?\s*$/.exec(
      e.clipboardData?.getData('text') ?? '',
    )
    if (!match) return
    e.preventDefault()
    setFields((f) => ({ ...f, lat: match[1], lng: match[2] }))
    setErrors(({ lat: _lat, lng: _lng, ...rest }) => rest)
  }

  // Props for one text field: its value, its error wiring, and a ref so the
  // form can move focus to it.
  const field = (key, extra = {}) => ({
    ref: (el) => (refs.current[key] = el),
    value: fields[key],
    onChange: set(key),
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `add-bin-${key}-error` : extra.hint ? `add-bin-${key}-hint` : undefined,
    ...extra.input,
  })
  const errorFor = (key) =>
    errors[key] && (
      <span className="field-error" id={`add-bin-${key}-error`}>
        {errors[key]}
      </span>
    )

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
        <form onSubmit={submit} className="modal-form" noValidate>
          <label>
            Name
            <input
              autoFocus
              {...field('name', { input: { placeholder: 'e.g. Market Square North', maxLength: MAX.name, required: true } })}
            />
            {errorFor('name')}
          </label>
          <label>
            Address
            <input
              {...field('address', { input: { placeholder: 'e.g. 200 Main St', maxLength: MAX.address, autoComplete: 'street-address' } })}
            />
            {errorFor('address')}
          </label>
          <label>
            Sensor ID
            <input
              {...field('deviceId', {
                hint: true,
                input: {
                  placeholder: 'e.g. SN-2601',
                  maxLength: MAX.deviceId,
                  autoCapitalize: 'off',
                  autoCorrect: 'off',
                  spellCheck: false,
                },
              })}
            />
            {errorFor('deviceId') || (
              <span className="field-hint" id="add-bin-deviceId-hint">
                The serial the sensor reports with. Leave empty to make one up for now.
              </span>
            )}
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
          {/* Left empty on purpose. A guessed default would put the bin's pin
              somewhere it isn't, and a crew would drive to it. Text fields, not
              type="number": number fields reject "43,72" silently in some
              browsers and offer no minus key on some phone keyboards. */}
          <div className="field-row">
            <label>
              Latitude
              <input
                {...field('lat', { input: { placeholder: 'e.g. 43.7254', required: true, autoComplete: 'off', onPaste: pastePair } })}
              />
              {errorFor('lat')}
            </label>
            <label>
              Longitude
              <input
                {...field('lng', { input: { placeholder: 'e.g. -79.4522', required: true, autoComplete: 'off', onPaste: pastePair } })}
              />
              {errorFor('lng')}
            </label>
          </div>

          {formError && (
            <p className="modal-error" role="alert">
              {formError}
            </p>
          )}
          {Object.keys(errors).length > 0 && (
            <p className="sr-only" role="alert">
              {Object.keys(errors).length === 1 ? 'One field needs fixing.' : `${Object.keys(errors).length} fields need fixing.`}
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
