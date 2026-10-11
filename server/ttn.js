// The Things Stack (The Things Network v3) webhook adapter.
//
// A TTN webhook posts its own envelope, not BinSight's flat
// { deviceId, fillPercentage, ... } body. This turns one into the other so the
// same rules in server/ingest.js apply to both. Point the TTN webhook at
// POST /api/uplink (with the X-Uplink-Secret header) and enable only "Uplink
// message"; see "Connecting The Things Network" in the README.
//
// The envelope (thethingsindustries.com/docs, "Data formats"):
//
//   {
//     "end_device_ids": { "device_id": "bin-07", "dev_eui": "70B3D57ED0051234", ... },
//     "received_at": "2026-...Z",
//     "uplink_message": {
//       "f_port": 1,
//       "f_cnt": 41,
//       "frm_payload": "gkHe",          // raw bytes, base64
//       "decoded_payload": { ... },     // what the payload formatter returned
//       ...
//     }
//   }
//
// Nothing here decodes raw radio bytes: a payload formatter configured in the
// TTN console does that, and must return fields named the way receiveUplink()
// expects (fillPercentage, batteryPercentage, optionally deviceTime). Its byte
// layout depends on the sensor model, so it can't be written here in advance.

/** Is this request body a TTN envelope rather than BinSight's own format? */
export function isTtnEnvelope(body) {
  return body != null && typeof body === 'object' && !Array.isArray(body) && 'end_device_ids' in body
}

/**
 * Translate a TTN envelope. Returns { payload } ready for receiveUplink(), or
 * { ignore: reason } for a message that carries no reading.
 *
 * `isRegistered(id)` picks which TTN identifier names the bin: the bin's
 * sensor ID in BinSight may be the TTN device ID ("bin-07") or the DevEUI
 * printed on the sensor ("70B3D57ED0051234", any letter case).
 */
export function fromTtn(body, isRegistered) {
  const ids = body.end_device_ids ?? {}
  const candidates = [ids.device_id, ids.dev_eui, ids.dev_eui?.toUpperCase(), ids.dev_eui?.toLowerCase()].filter(
    (id) => typeof id === 'string' && id !== '',
  )
  if (candidates.length === 0) return { ignore: 'no device_id or dev_eui in end_device_ids' }
  const deviceId = candidates.find(isRegistered) ?? candidates[0]

  const uplink = body.uplink_message
  // Joins, downlink acks and the like, if the webhook has them switched on.
  if (uplink == null || typeof uplink !== 'object') return { ignore: 'not an uplink message', deviceId }

  const decoded = uplink.decoded_payload
  if (decoded == null || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return {
      ignore: 'no decoded_payload: set up a payload formatter for this device in the TTN console',
      deviceId,
    }
  }

  return {
    deviceId,
    payload: {
      fillPercentage: decoded.fillPercentage,
      batteryPercentage: decoded.batteryPercentage,
      deviceTime: decoded.deviceTime,
      lat: decoded.lat,
      lng: decoded.lng,
      deviceId,
      // TTN leaves zero-valued fields out of its JSON, so the first frame after
      // a join arrives with no f_cnt at all. Treating that as "unknown" would
      // hide the counter restart that rejoin detection looks for (store.js).
      // Uplinks simulated from the TTN console aren't real frames; giving them
      // a counter would make every test after the first a "duplicate".
      fCnt: body.simulated === true ? null : (uplink.f_cnt ?? 0),
    },
  }
}
