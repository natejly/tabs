import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatUptime, groupBySurface, levelBadge, type HealthError } from '../renderer/src/lib/health'
import { ADVANCED_PAGES, visibleSettingsPages } from '../renderer/src/lib/nav'

const row = (surface: string, level: HealthError['level'], msg = 'm'): HealthError => ({ ts: 't', source: 's', scope: 'c', level, surface, msg })

test('errors group by surface, worst level then busiest first', () => {
  const g = groupBySurface([row('push', 'soft'), row('send', 'soft'), row('send', 'loud'), row('http', 'soft'), row('http', 'soft')])
  assert.deepEqual(g.map((x) => [x.surface, x.worst, x.rows.length]), [['send', 'loud', 2], ['http', 'soft', 2], ['push', 'soft', 1]])
  assert.deepEqual(groupBySurface([]), [])
})

test('badges and uptime format', () => {
  assert.deepEqual(['loud', 'soft', 'silent'].map((l) => levelBadge(l as HealthError['level'])), ['bad', 'warn', ''])
  assert.deepEqual([5 * 60_000, 90 * 60_000, 50 * 3_600_000].map(formatUptime), ['5m', '1h 30m', '2d 2h'])
})

test('Raw health is a Dev mode page; Health is always visible', () => {
  assert.ok(ADVANCED_PAGES.includes('rawhealth') && !ADVANCED_PAGES.includes('health'))
  assert.ok(visibleSettingsPages(false).includes('health') && !visibleSettingsPages(false).includes('rawhealth'))
  assert.ok(visibleSettingsPages(true).includes('health') && visibleSettingsPages(true).includes('rawhealth'))
})
