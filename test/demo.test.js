// The website demo's simulated fleet (src/demo/simulation.js): it has to
// hand the real app the same shapes and follow the same rules as the server.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSimulation } from '../src/demo/simulation.js'

const MINUTE = 60 * 1000

// A controllable clock and a repeatable random sequence.
function setup() {
  let t = Date.UTC(2026, 9, 1, 15, 0)
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
  const clock = { now: () => t, advance: (ms) => (t += ms) }
  return { sim: createSimulation({ random, now: clock.now }), clock }
}

test('the demo opens with every status on show', () => {
  const { sim } = setup()
  const bins = sim.snapshot()
  assert.equal(bins.length, 14)
  const statuses = new Set(bins.map((b) => b.status))
  for (const s of ['ok', 'warning', 'full', 'offline']) assert.ok(statuses.has(s), `no ${s} bin`)
  assert.ok(bins.some((b) => b.batteryPercentage < 20), 'no low-battery bin')
  assert.deepEqual(bins.map((b) => b.name), [...bins.map((b) => b.name)].sort((a, b) => a.localeCompare(b)))
})

test('history looks like a real sensor and ends at the live reading', () => {
  const { sim } = setup()
  for (const bin of sim.snapshot()) {
    const h = sim.history(bin.id, 30)
    assert.equal(h.readings, h.points.length)
    assert.equal(h.complete, true)
    assert.ok(h.points.every((p, i) => i === 0 || p.timestamp >= h.points[i - 1].timestamp), 'not oldest first')
    assert.ok(h.points.every((p) => p.fillPercentage >= 0 && p.fillPercentage <= 100))
    const last = h.points.at(-1)
    assert.equal(last.fillPercentage, bin.fillPercentage)
    assert.equal(last.timestamp, bin.lastUpdated)
    assert.equal(h.collections, h.points.filter((p) => p.source === 'collection').length)
  }
  const busy = sim.snapshot().find((b) => b.name === 'Food court east')
  assert.ok(sim.history(busy.id, 30).collections >= 8, 'a busy bin gets emptied often')
  assert.ok(sim.history(busy.id, 7).readings < sim.history(busy.id, 30).readings)
})

test('marking a bin emptied records one pickup, however many taps', () => {
  const { sim } = setup()
  const bin = sim.snapshot().find((b) => b.status === 'full')
  const before = sim.history(bin.id, 1).collections
  assert.equal(sim.collect(bin.id).fillPercentage, 0)
  sim.collect(bin.id)
  assert.equal(sim.history(bin.id, 1).collections, before + 1)
  assert.throws(() => sim.collect('bin-999'), /no longer registered/)
})

test('live readings rise, stop at 100, and an overflowing bin gets emptied', () => {
  const { sim, clock } = setup()
  const offline = sim.snapshot().find((b) => b.status === 'offline')
  const start = sim.snapshot().find((b) => b.name === 'Food court east')
  for (let i = 0; i < 60; i++) {
    clock.advance(4000)
    sim.tick()
  }
  const after = sim.snapshot().find((b) => b.id === start.id)
  assert.ok(after.fillPercentage > start.fillPercentage || sim.history(start.id, 1).collections > 0)
  assert.ok(sim.snapshot().every((b) => b.fillPercentage <= 100))
  // The sensor that stopped reporting stays stopped.
  assert.deepEqual(sim.snapshot().find((b) => b.id === offline.id), offline)

  // Long enough for every live bin to have overflowed and been emptied once.
  for (let i = 0; i < 400; i++) {
    clock.advance(4000)
    sim.tick()
  }
  const pickups = sim.snapshot().filter((b) => b.status !== 'offline').map((b) => sim.history(b.id, 1).collections)
  assert.ok(pickups.every((n) => n >= 1), 'a full bin was left full forever')
})

test('adding a bin checks what the server checks', () => {
  const { sim } = setup()
  assert.throws(() => sim.add({ name: 'X', lat: '', lng: 1 }), /lat must be a number/)
  assert.throws(() => sim.add({ name: 'X', lat: 1, lng: 1, type: 'Skip' }), /type must be one of/)
  assert.throws(() => sim.add({ name: 'X', lat: 1, lng: 1, deviceId: 'DEMO-0001' }), /already registered/)
  const bin = sim.add({ name: 'Gym door', lat: 43.64, lng: -79.42, deviceId: 'SN-77' })
  assert.equal(bin.fillPercentage, 0)
  assert.equal(bin.capacityLiters, 120)
  assert.equal(sim.history(bin.id, 7).readings, 0, 'a new bin has no readings until it reports')
  assert.ok(sim.snapshot().some((b) => b.id === bin.id))
})

test('"Simulate bins" numbers on and keeps to its limits', () => {
  const { sim } = setup()
  assert.throws(() => sim.simulate(0), /between 1 and 50/)
  assert.equal(sim.simulate(2).created, 2)
  const { bins } = sim.simulate(1)
  assert.equal(bins[0].name, 'Demo bin 3')
  assert.equal(bins[0].simulated, true)
  assert.throws(() => sim.simulate(50) && sim.simulate(50), /Maximum 100/)
})

test('remove and reset tell listeners, like the server WebSocket', () => {
  const { sim } = setup()
  const messages = []
  sim.subscribe((m) => messages.push(m.type))
  const [first] = sim.snapshot()
  sim.remove(first.id)
  assert.ok(!sim.snapshot().some((b) => b.id === first.id))
  assert.throws(() => sim.history(first.id), /no longer registered/)
  sim.reset()
  assert.equal(sim.snapshot().length, 14)
  assert.deepEqual(messages, ['bin-removed', 'bins'])
})
