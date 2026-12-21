import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { clock, dayText, hour12Of, setSystemHour12, setSystemLocale, setTimeFormat, subscribeSystemTime, systemTimeVersion, withClock } from '../renderer/src/lib/timeFormat'
import { formatDay, formatTime12 } from '../renderer/src/lib/format'
import { hour12From } from '../shared/systemLook'

const sp = (x: string) => x.replace(/\s/g, ' ')
const at = new Date(2026, 11, 19, 15, 4).getTime()
beforeEach(() => { setTimeFormat('system'); setSystemHour12(undefined); setSystemLocale(undefined) })

test('hour12From: the 24-hour switch wins, then the 12-hour one, else the locale decides', () => {
  assert.equal(hour12From(true, false), false)
  assert.equal(hour12From(false, true), true)
  assert.equal(hour12From(false, false), undefined)
  assert.equal(hour12From(undefined, undefined), undefined)
})

test('hour12Of: the Tabs pick overrides the system choice, which overrides the locale', () => {
  assert.equal(hour12Of('system', undefined), undefined)
  assert.equal(hour12Of('system', false), false)
  assert.equal(hour12Of('12h', false), true)
  assert.equal(hour12Of('24h', true), false)
  assert.deepEqual(withClock({ hour: 'numeric' }, 'system', undefined), { hour: 'numeric' })
})

test('clock follows the system 12/24-hour choice and the Tabs override', () => {
  setSystemHour12(false)
  assert.equal(clock(at), '15:04')
  setSystemHour12(true)
  assert.equal(sp(clock(at)), '3:04 PM')
  setTimeFormat('24h')
  assert.equal(clock(at), '15:04')
})

test('formatDay: time today, Yesterday, weekday this week, short date later', () => {
  setSystemHour12(true)
  const now = new Date(2026, 11, 19, 15, 0).getTime()
  assert.equal(sp(formatDay(new Date(2026, 11, 19, 9, 5).getTime(), now)), '9:05 AM')
  assert.equal(formatDay(new Date(2026, 11, 18, 23, 0).getTime(), now), 'Yesterday')
  assert.equal(formatDay(new Date(2026, 11, 15, 12, 0).getTime(), now), 'Tuesday')
  assert.equal(formatDay(new Date(2026, 10, 1, 12, 0).getTime(), now), 'Nov 1')
})

test('formatTime12 follows the region default, the system switch and the Tabs pick like clock', () => {
  setSystemLocale('en-GB')
  assert.equal(formatTime12('15:04'), '15:04')
  setSystemHour12(true)
  assert.equal(formatTime12('15:04').toLowerCase(), '3:04 pm')
  setTimeFormat('24h')
  assert.equal(formatTime12('15:04'), '15:04')
  assert.equal(formatTime12('bad'), 'bad')
})

test('a system hour12 or locale change notifies subscribers once, and only when it changes', () => {
  let n = 0
  const off = subscribeSystemTime(() => { n++ })
  const v = systemTimeVersion()
  setSystemHour12(true)
  setSystemHour12(true)
  setSystemLocale('en-GB')
  setSystemLocale('en-GB')
  off()
  setSystemHour12(false)
  assert.equal(n, 2)
  assert.ok(systemTimeVersion() > v)
})

test('an English interface follows the system language and region; junk tags are ignored', () => {
  const d = new Date(2026, 11, 19, 15, 4).getTime()
  setSystemLocale('en-GB')
  assert.equal(dayText(d, { day: 'numeric', month: 'numeric', year: 'numeric' }), '19/12/2026')
  setSystemLocale('en-US')
  assert.equal(dayText(d, { day: 'numeric', month: 'numeric', year: 'numeric' }), '12/19/2026')
  setSystemLocale('not a tag!')
  assert.doesNotThrow(() => dayText(d))
})
