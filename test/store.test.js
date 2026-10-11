// Registry, ingest and pickup rules, against an in-memory database.
// Run with `npm test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.BINSIGHT_DB = ':memory:'
const store = await import('../server/store.js')
const { receiveUplink } = await import('../server/ingest.js')

const MIN = 60 * 1000
const DAY = 24 * 60 * MIN
let serial = 0
const newBin = (fields = {}) =>
  store.addBin({ name: 'Test bin', lat: 43.7, lng: -79.4, deviceId: `SN-T${++serial}`, ...fields })

test('provisioning rejects bad input instead of storing it', () => {
  const rejects = (fields, pattern) => assert.throws(() => newBin(fields), pattern)
  rejects({ lat: null }, /lat must be a number/) // Number(null) is 0: used to land at (0, 0)
  rejects({ lng: '' }, /lng must be a number/)
  rejects({ lat: true }, /lat must be a number/)
  rejects({ lat: 91 }, /lat must be a number/)
  rejects({ name: 'N'.repeat(101) }, /name must be 100 characters/)
  rejects({ name: { evil: true } }, /name must be text/)
  rejects({ address: 'A'.repeat(201) }, /address must be 200 characters/)
  rejects({ deviceId: 'D'.repeat(129) }, /deviceId must be 128 characters/)
  rejects({ type: 'Spaceship' }, /type must be one of/)
  rejects({ capacityLiters: 1e15 }, /capacityLiters must be a number/)
})

test('a device ID at the limit can be registered and can report', () => {
  const deviceId = 'D'.repeat(store.MAX_DEVICE_ID_LENGTH)
  newBin({ deviceId })
  assert.equal(receiveUplink({ deviceId, fillPercentage: 40 }).status, 'accepted')
})

test('a duplicate device ID is refused with a clear reason', () => {
  newBin({ deviceId: 'SN-DUP' })
  assert.throws(() => newBin({ deviceId: 'SN-DUP' }), /already registered/)
})

test('repeated "Mark emptied" with no reading in between counts as one pickup', () => {
  const bin = newBin()
  receiveUplink({ deviceId: bin.deviceId, fillPercentage: 80, fCnt: 1 })
  store.markCollected(bin.id)
  store.markCollected(bin.id) // retry after a lost response, or a double tap
  const pickups = () => store.getHistory(bin.id, { days: 1 }).points.filter((p) => p.source === 'collection').length
  assert.equal(pickups(), 1)
  assert.equal(store.getHistory(bin.id, { days: 1 }).collections, 1)

  receiveUplink({ deviceId: bin.deviceId, fillPercentage: 45, fCnt: 2 })
  store.markCollected(bin.id) // a real second pickup
  assert.equal(pickups(), 2)
  assert.equal(store.getBin(bin.id).fillPercentage, 0)
})

test('history points say whether they are sensor readings or pickups', () => {
  const bin = newBin()
  receiveUplink({ deviceId: bin.deviceId, fillPercentage: 70, fCnt: 1 })
  store.markCollected(bin.id)
  const sources = store.getHistory(bin.id, { days: 1 }).points.map((p) => p.source).sort()
  assert.deepEqual(sources, ['collection', 'uplink'])
})

test('a busy sensor\'s month is summarised for the chart, not cut to the last few days', () => {
  const bin = newBin()
  const now = Date.now()
  const span = 29 * DAY
  const n = 6000 // more than one chart holds: about one reading every 7 minutes
  for (let i = 0; i < n; i++) {
    store.ingestUplink({
      deviceId: bin.deviceId,
      fillPercentage: i === 10 ? 99 : 20, // one early overflow
      batteryPercentage: 90,
      receivedAt: now - span + Math.floor((i * span) / n),
    })
  }
  store.markCollected(bin.id)

  const chart = store.getHistory(bin.id, { days: 30 })
  assert.equal(chart.readings, n + 1)
  assert.equal(chart.collections, 1)
  assert.equal(chart.complete, false)
  assert.ok(chart.points.length <= 5000, `${chart.points.length} points`)
  assert.ok(chart.points[0].timestamp < now - 28 * DAY, 'covers the whole month, not just the newest readings')
  assert.ok(chart.points.some((p) => p.fillPercentage === 99), 'the peak survives')
  assert.ok(chart.points.some((p) => p.source === 'collection'), 'pickups are all kept')

  const all = store.getHistory(bin.id, { days: 30, full: true })
  assert.equal(all.points.length, n + 1)
  assert.equal(all.complete, true)
})

test('retention deletes old readings and keeps recent ones', () => {
  const bin = newBin()
  const now = Date.now()
  store.ingestUplink({ deviceId: bin.deviceId, fillPercentage: 10, receivedAt: now - 100 * DAY })
  store.ingestUplink({ deviceId: bin.deviceId, fillPercentage: 30, receivedAt: now - DAY })
  const before = store.getBin(bin.id)
  assert.ok(store.pruneReadings(now - 90 * DAY) >= 1)
  assert.deepEqual(store.getHistory(bin.id, { days: 365 }).points.map((p) => p.fillPercentage), [30])
  assert.deepEqual(store.getBin(bin.id), before, 'the bin itself is untouched')
})

test('removing an unknown bin reports false', () => {
  assert.equal(store.removeBin('bin-does-not-exist'), false)
})

test('frame counters: duplicates ignored, gaps counted, late frames kept out of live state', () => {
  const bin = newBin()
  const t0 = Date.now()
  const up = (fCnt, fill, atMin) =>
    store.ingestUplink({ deviceId: bin.deviceId, fCnt, fillPercentage: fill, batteryPercentage: 90, receivedAt: t0 + atMin * MIN })

  assert.equal(up(1, 40, 1).status, 'accepted')
  assert.equal(up(1, 40, 2).status, 'duplicate') // webhook retry
  const gap = up(5, 50, 3)
  assert.equal(gap.gap, 3) // frames 2-4 lost in transit
  const late = up(4, 10, 4)
  assert.equal(late.stale, true) // arrived late: logged, but live fill stays 50
  assert.equal(store.getBin(bin.id).fillPercentage, 50)
})

test('a device that rejoins (counter restarts) keeps updating instead of going silent', () => {
  const bin = newBin()
  const t0 = Date.now()
  let r
  for (let f = 0; f <= 30; f++) {
    r = store.ingestUplink({ deviceId: bin.deviceId, fCnt: f, fillPercentage: 40, batteryPercentage: 90, receivedAt: t0 + f * 30 * MIN })
  }
  assert.equal(r.bin.lastFCnt, 30)

  // Battery swap: an hour of silence, then the counter starts again at 0.
  const afterSwap = t0 + 30 * 30 * MIN + 60 * MIN
  r = store.ingestUplink({ deviceId: bin.deviceId, fCnt: 0, fillPercentage: 75, batteryPercentage: 100, receivedAt: afterSwap })
  assert.equal(r.status, 'accepted')
  assert.equal(r.rejoined, true)
  assert.equal(store.getBin(bin.id).fillPercentage, 75)

  // Its next frames are new readings, not "duplicates" of the old session's.
  r = store.ingestUplink({ deviceId: bin.deviceId, fCnt: 1, fillPercentage: 77, batteryPercentage: 100, receivedAt: afterSwap + 30 * MIN })
  assert.equal(r.status, 'accepted')
  assert.equal(store.getBin(bin.id).fillPercentage, 77)
})

test('uplinks are validated before they reach the database', () => {
  const bin = newBin()
  assert.equal(receiveUplink({ deviceId: bin.deviceId }).status, 'invalid') // no readings at all
  assert.equal(receiveUplink({ deviceId: bin.deviceId, fillPercentage: 'lots' }).status, 'invalid')
  assert.equal(receiveUplink({ deviceId: 'SN-NOT-REGISTERED', fillPercentage: 10 }).status, 'unknown-device')
  assert.equal(receiveUplink({ deviceId: bin.deviceId, fillPercentage: 140 }).bin.fillPercentage, 100) // clamped
})

test('an empty or non-numeric reading is refused, not stored as 0%', () => {
  const bin = newBin()
  receiveUplink({ deviceId: bin.deviceId, fillPercentage: 90 })
  // Number('') === Number(false) === Number([]) === 0: a broken payload
  // formatter used to make a full bin look empty.
  for (const bad of ['', '   ', false, [], {}]) {
    assert.equal(receiveUplink({ deviceId: bin.deviceId, fillPercentage: bad }).status, 'invalid', JSON.stringify(bad))
  }
  assert.equal(store.getBin(bin.id).fillPercentage, 90)
  assert.equal(receiveUplink({ deviceId: bin.deviceId, fillPercentage: '42' }).bin.fillPercentage, 42)
})
