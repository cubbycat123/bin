// The Things Network webhook envelope -> BinSight reading. Run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTtnEnvelope, fromTtn } from '../server/ttn.js'

const envelope = (uplink, ids = { device_id: 'bin-07', dev_eui: '70B3D57ED0051234' }, extra = {}) => ({
  end_device_ids: ids,
  received_at: '2026-10-11T09:00:00Z',
  uplink_message: uplink,
  ...extra,
})
const none = () => false

test('tells a TTN envelope from BinSight\'s own format', () => {
  assert.equal(isTtnEnvelope(envelope({})), true)
  assert.equal(isTtnEnvelope({ deviceId: 'SN-1', fillPercentage: 40 }), false)
  assert.equal(isTtnEnvelope(null), false)
  assert.equal(isTtnEnvelope([]), false)
})

test('maps the decoded payload and frame counter', () => {
  const out = fromTtn(envelope({ f_cnt: 41, decoded_payload: { fillPercentage: 63.5, batteryPercentage: 88 } }), none)
  assert.deepEqual(
    { ...out.payload },
    { deviceId: 'bin-07', fillPercentage: 63.5, batteryPercentage: 88, deviceTime: undefined, lat: undefined, lng: undefined, fCnt: 41 },
  )
})

test('names the bin by TTN device ID or by DevEUI, whichever is registered', () => {
  const up = { decoded_payload: { fillPercentage: 10 } }
  assert.equal(fromTtn(envelope(up), (id) => id === 'bin-07').deviceId, 'bin-07')
  assert.equal(fromTtn(envelope(up), (id) => id === '70B3D57ED0051234').deviceId, '70B3D57ED0051234')
  assert.equal(fromTtn(envelope(up), (id) => id === '70b3d57ed0051234').deviceId, '70b3d57ed0051234')
  assert.equal(fromTtn(envelope(up), none).deviceId, 'bin-07', 'unregistered: report the TTN device ID')
})

test('a missing f_cnt is frame 0 (TTN leaves zeros out), except for console-simulated uplinks', () => {
  assert.equal(fromTtn(envelope({ decoded_payload: { fillPercentage: 5 } }), none).payload.fCnt, 0)
  const simulated = envelope({ f_cnt: 3, decoded_payload: { fillPercentage: 5 } }, undefined, { simulated: true })
  assert.equal(fromTtn(simulated, none).payload.fCnt, null)
})

test('messages without a reading are ignored with a reason', () => {
  assert.match(fromTtn(envelope(undefined), none).ignore, /not an uplink/)
  assert.match(fromTtn(envelope({ f_cnt: 2, frm_payload: 'AQI=' }), none).ignore, /payload formatter/)
  assert.match(fromTtn({ end_device_ids: {} }, none).ignore, /no device_id/)
})
