import type { UpcomingMeeting } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bannerText, pickUpcoming, pollUpcoming } from '../renderer/src/plugins/meetings/lib/upcoming'

const NOW = 1_000_000_000
const min = (n: number) => n * 60_000
const ev = (id: string, startsIn: number, over: Partial<UpcomingMeeting> = {}): UpcomingMeeting => ({ id, title: id, startsAt: NOW + min(startsIn), attendees: ['sam@x.com'], ...over })

test('ignores solo, past and far events; picks the soonest', () => {
  const list = [ev('solo', 2, { attendees: [] }), ev('past', -3), ev('far', 11), ev('b', 8), ev('a', 3), ev('link', 1, { attendees: [], link: 'https://meet.x/y' })]
  assert.equal(pickUpcoming(list, NOW)?.id, 'link')
  assert.equal(pickUpcoming(list.filter((m) => m.id !== 'link'), NOW)?.id, 'a')
  assert.equal(pickUpcoming([ev('solo', 2, { attendees: [] }), ev('past', -3), ev('far', 11)], NOW), null)
  assert.equal(pickUpcoming(list, NOW, new Set(['link', 'a']))?.id, 'b')
})
test('banner copy', () => {
  assert.equal(bannerText(ev('Standup', 2), NOW), 'Standup starts in 2 min. Take notes?')
  assert.equal(bannerText(ev('Standup', 0.2), NOW), 'Standup starts in 1 min. Take notes?')
})
test('poll honours the suggest pref and does not fetch when off', async () => {
  let fetched = 0
  const d = { suggest: () => false, fetch: async () => { fetched++; return [ev('a', 2)] }, now: () => NOW }
  assert.equal(await pollUpcoming(d), null)
  assert.equal(fetched, 0)
  assert.equal((await pollUpcoming({ ...d, suggest: () => true }))?.id, 'a')
})
