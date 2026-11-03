import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MeetingCardData } from '@boathouse/protocol'
import plugin from './index.js'
import { meetingsCards } from './cards.js'

const spec = meetingsCards['meetings.card']!
const base: MeetingCardData = { meetingId: 'm1', title: 'Sync', state: 'live', startedAt: 1000, hasThem: true }

test('cards keys match widgets keys', () => {
  assert.deepEqual(Object.keys(plugin.cards ?? {}).sort(), Object.keys(plugin.widgets ?? {}).sort())
})

test('exact model per state', () => {
  assert.deepEqual(spec.model(base), { title: 'Sync', chip: 'Recording', lines: ['Me + Them'], rows: [], actions: [] })
  assert.deepEqual(spec.model({ ...base, state: 'processing', hasThem: false }), { title: 'Sync', chip: 'Writing notes…', lines: ['Me'], rows: [], actions: [] })
  assert.deepEqual(spec.model({ ...base, state: 'ended', endedAt: 1000 + 725_000 }), { title: 'Sync', chip: 'Ended', lines: ['12:05 · Me + Them'], rows: [], actions: [] })
  assert.deepEqual(spec.model({ ...base, state: 'failed', endedAt: 1000 + 3_725_000, hasThem: false }), { title: 'Sync', chip: 'Failed', lines: ['1:02:05 · Me'], rows: [], actions: [] })
})

test('malformed input gives undefined and never throws', () => {
  for (const bad of [undefined, null, 5, 'x', [], {}, { ...base, title: 3 }, { ...base, startedAt: 'a' }, { ...base, state: undefined }]) assert.equal(spec.model(bad), undefined)
})

test('round trip through the widget parser', () => {
  const data = plugin.widgets!['meetings.card']!.parse({ ...base, state: 'ended', endedAt: 61_000 })
  assert.deepEqual(spec.model(data), { title: 'Sync', chip: 'Ended', lines: ['01:00 · Me + Them'], rows: [], actions: [] })
})
