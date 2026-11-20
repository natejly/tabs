import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatUptime, groupBySurface, levelBadge, type HealthError } from '../renderer/src/lib/health'
import { ADVANCED_PAGES, resolvePage, visibleSettingsPages } from '../renderer/src/lib/nav'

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

test('Raw health, Server and Logs are Dev mode pages; their old ids still resolve', () => {
  for (const p of ['advanced/logs', 'advanced/server'] as const) assert.ok(ADVANCED_PAGES.includes(p) && !visibleSettingsPages(false).includes(p) && visibleSettingsPages(true).includes(p), p)
  assert.equal(resolvePage('rawhealth'), 'advanced/logs')
  assert.equal(resolvePage('health'), 'advanced/logs') // findings render on Logs
})
