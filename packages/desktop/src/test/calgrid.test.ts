import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, conflicts, dayBounds, dayEvents, freeSegments, hhmm, instantOf, layout, localOf, moveBy, resizeEnd, snap, toLocal, wall, windowFor, type GEvent } from '../renderer/src/plugins/google/calgrid'

const NY = 'America/New_York'
const ev = (id: string, start: string, end: string, o: Partial<GEvent> = {}): GEvent => ({ id, title: id, start, end, allDay: false, ...o })

test('layout: overlapping events sit side by side, clusters are independent, touching events do not overlap', () => {
  const l = layout([{ startMin: 540, endMin: 600 }, { startMin: 570, endMin: 630 }, { startMin: 600, endMin: 660 }, { startMin: 900, endMin: 960 }])
  assert.deepEqual(l, [{ col: 0, cols: 2 }, { col: 1, cols: 2 }, { col: 0, cols: 2 }, { col: 0, cols: 1 }])
  assert.deepEqual(layout([{ startMin: 540, endMin: 600 }, { startMin: 600, endMin: 660 }]), [{ col: 0, cols: 1 }, { col: 0, cols: 1 }])
  assert.deepEqual(layout([]), [])
})
test('layout: three-way overlap uses three columns; input order does not matter', () => {
  const l = layout([{ startMin: 600, endMin: 660 }, { startMin: 540, endMin: 700 }, { startMin: 550, endMin: 620 }])
  assert.deepEqual(l.map((x) => x.cols), [3, 3, 3])
  assert.equal(new Set(l.map((x) => x.col)).size, 3)
})

test('wall + dayBounds respect the zone, including DST days', () => {
  assert.deepEqual(wall(Date.parse('2026-10-21T14:30:00Z'), NY), { date: '2026-10-21', min: 630 })
  assert.deepEqual(wall(Date.parse('2026-10-21T14:30:00Z'), 'Asia/Tokyo'), { date: '2026-10-21', min: 1410 })
  const h = (d: string, tz = NY) => { const b = dayBounds(d, tz); return (b.end - b.start) / 3_600_000 }
  assert.equal(h('2026-03-08'), 23) // spring forward
  assert.equal(h('2026-11-01'), 25) // fall back
  assert.equal(h('2026-10-21'), 24)
  assert.equal(dayBounds('2026-10-21', NY).start, Date.parse('2026-10-21T04:00:00Z'))
})
test('timed events land at their local wall-clock minute on DST days', () => {
  assert.deepEqual(dayEvents([ev('a', '2026-03-08T09:00:00-04:00', '2026-03-08T10:00:00-04:00')], '2026-03-08', NY).timed.map((e) => [e.startMin, e.endMin]), [[540, 600]])
  assert.deepEqual(dayEvents([ev('a', '2026-11-01T09:00:00-05:00', '2026-11-01T09:30:00-05:00')], '2026-11-01', NY).timed.map((e) => [e.startMin, e.endMin]), [[540, 570]])
  // spans the fall-back repeat hour: wall minutes, not elapsed
  assert.deepEqual(dayEvents([ev('a', '2026-11-01T00:30:00-04:00', '2026-11-01T02:30:00-05:00')], '2026-11-01', NY).timed.map((e) => [e.startMin, e.endMin]), [[30, 150]])
  // the same instant in another zone lands elsewhere
  assert.deepEqual(dayEvents([ev('a', '2026-10-21T14:00:00Z', '2026-10-21T15:00:00Z')], '2026-10-21', 'Asia/Tokyo').timed.map((e) => [e.startMin, e.endMin]), [[1380, 1440]])
})
test('events crossing midnight are clipped to each day; events outside the day are dropped', () => {
  const e = [ev('n', '2026-10-21T23:00:00-04:00', '2026-10-22T01:00:00-04:00')]
  assert.deepEqual(dayEvents(e, '2026-10-21', NY).timed.map((x) => [x.startMin, x.endMin]), [[1380, 1440]])
  assert.deepEqual(dayEvents(e, '2026-10-22', NY).timed.map((x) => [x.startMin, x.endMin]), [[0, 60]])
  assert.equal(dayEvents(e, '2026-10-23', NY).timed.length, 0)
})
test('all-day events go to the strip, the end date is exclusive, multi-day spans cover every day', () => {
  const one = ev('o', '2026-10-21', '2026-10-22', { allDay: true })
  const span = ev('s', '2026-10-21', '2026-10-24', { allDay: true })
  assert.deepEqual(dayEvents([one, span], '2026-10-21', NY).allDay.map((x) => x.id), ['o', 's'])
  assert.deepEqual(dayEvents([one, span], '2026-10-22', NY).allDay.map((x) => x.id), ['s'])
  assert.deepEqual(dayEvents([one, span], '2026-10-24', NY).allDay.map((x) => x.id), [])
  assert.equal(dayEvents([one], '2026-10-21', NY).timed.length, 0)
})
test('a zero-length event still gets a 15 minute slot', () => {
  assert.deepEqual(dayEvents([ev('z', '2026-10-21T10:00:00-04:00', '2026-10-21T10:00:00-04:00')], '2026-10-21', NY).timed.map((x) => [x.startMin, x.endMin]), [[600, 615]])
})

test('conflicts: strict overlap, ignores itself, all-day and touching events; sorted by start', () => {
  const others = [{ id: 'a', title: 'Standup', startMin: 600, endMin: 630 }, { id: 'b', title: 'Early', startMin: 540, endMin: 600 }, { id: 'c', title: 'Late', startMin: 630, endMin: 660 }, { id: 'd', title: 'Mid', startMin: 590, endMin: 610 }]
  assert.deepEqual(conflicts({ startMin: 600, endMin: 630 }, others).map((x) => x.id), ['d', 'a'])
  assert.deepEqual(conflicts({ id: 'a', startMin: 600, endMin: 630 }, others).map((x) => x.id), ['d'])
  assert.deepEqual(conflicts({ startMin: 660, endMin: 700 }, others), [])
})

test('snap rounds to 15 minutes; move keeps the duration; resize keeps a 15 minute minimum; both clamp to the day', () => {
  assert.deepEqual([snap(0), snap(7), snap(8), snap(22), snap(23)], [0, 0, 15, 15, 30])
  assert.deepEqual(moveBy(600, 660, 37), { startMin: 630, endMin: 690 })
  assert.deepEqual(moveBy(600, 660, -1000), { startMin: 0, endMin: 60 })
  assert.deepEqual(moveBy(1380, 1440, 500), { startMin: 1380, endMin: 1440 })
  assert.deepEqual(moveBy(607, 667, 0), { startMin: 600, endMin: 660 }) // an unsnapped start snaps
  assert.deepEqual(resizeEnd(600, 660, 20), { startMin: 600, endMin: 675 })
  assert.deepEqual(resizeEnd(600, 660, -500), { startMin: 600, endMin: 615 })
  assert.deepEqual(resizeEnd(600, 660, 9999), { startMin: 600, endMin: 1440 })
})

test('free time is what the busy blocks leave inside the window', () => {
  assert.deepEqual(freeSegments([{ startMin: 600, endMin: 660 }, { startMin: 630, endMin: 720 }, { startMin: 480, endMin: 500 }], 480, 840), [{ startMin: 500, endMin: 600 }, { startMin: 720, endMin: 840 }])
  assert.deepEqual(freeSegments([], 480, 540), [{ startMin: 480, endMin: 540 }])
  assert.deepEqual(freeSegments([{ startMin: 0, endMin: 1440 }], 480, 540), [])
})
test('window: working hours by default, grown to fit events, 24 h when expanded', () => {
  assert.deepEqual(windowFor([], false), { from: 480, to: 1140 })
  assert.deepEqual(windowFor([{ startMin: 600, endMin: 660 }], false), { from: 480, to: 1140 })
  assert.deepEqual(windowFor([{ startMin: 390, endMin: 420 }, { startMin: 1180, endMin: 1230 }], false), { from: 360, to: 1260 })
  assert.deepEqual(windowFor([{ startMin: 600, endMin: 660 }], true), { from: 0, to: 1440 })
})

test('date helpers', () => {
  assert.equal(addDays('2026-10-31', 1), '2026-11-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(hhmm(0), '00:00'); assert.equal(hhmm(615), '10:15')
  assert.equal(toLocal('2026-10-21', 615), '2026-10-21T10:15')
  assert.equal(toLocal('2026-10-21', 1440), '2026-10-22T00:00')
})

test('instantOf/localOf count real elapsed time on DST days', () => {
  const mins = (a: string, b: string) => (instantOf(b, NY) - instantOf(a, NY)) / 60_000
  assert.equal(mins('2026-03-08T01:00', '2026-03-08T03:00'), 60) // spring forward: 2:00-3:00 does not exist
  assert.equal(mins('2026-11-01T00:30', '2026-11-01T03:00'), 210) // fall back: the 1 o'clock hour happens twice
  assert.equal(mins('2026-10-21T10:00', '2026-10-21T11:00'), 60)
  assert.equal(localOf(instantOf('2026-03-08T01:30', NY) + 60 * 60_000, NY), '2026-03-08T03:30') // a 60 min event from 1:30 ends at 3:30
  assert.equal(localOf(instantOf('2026-11-01T00:30', NY) + 180 * 60_000, NY), '2026-11-01T02:30')
  assert.equal(localOf(instantOf('2026-10-21T14:05', 'Asia/Tokyo'), 'Asia/Tokyo'), '2026-10-21T14:05')
})
