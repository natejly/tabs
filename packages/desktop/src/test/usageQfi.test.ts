// QF-I (memory-usage-07, -08, -12): Usage page month range, payer labels, unpriced-model copy.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { daysFor, RANGE_DAYS, routeName } from '../renderer/src/lib/usageView'

const at = (iso: string) => Date.parse(iso)

test('daysFor: a fixed count for every range but This month', () => {
  for (const r of ['today', '7d', '30d', '90d'] as const) assert.equal(daysFor(r, at('2026-11-12T12:00:00Z'), 'UTC'), RANGE_DAYS[r])
})

test('daysFor: This month is the days since the 1st, so the Details table matches the headline', () => {
  assert.equal(daysFor('month', at('2026-11-05T12:00:00Z'), 'UTC'), 5)
  assert.equal(daysFor('month', at('2026-10-31T12:00:00Z'), 'UTC'), 31)
  assert.equal(daysFor('month', at('2026-11-01T12:00:00Z'), 'UTC'), 1)
})

test('daysFor: the day is the owner\'s local day across a timezone boundary', () => {
  const t = at('2026-11-05T02:00:00Z') // still Nov 4 in Los Angeles, already Nov 5 in UTC
  assert.equal(daysFor('month', t, 'America/Los_Angeles'), 4)
  assert.equal(daysFor('month', t, 'UTC'), 5)
  assert.equal(daysFor('month', at('2026-11-01T03:00:00Z'), 'America/Los_Angeles'), 31) // Oct 31 there: 31 days, the old month
})

test('daysFor: This month reads the day in ja, ko and zh-Hans, whose day text carries a unit suffix', async () => {
  const { loadLocale, setLocale } = await import('../shared/i18n')
  try {
    for (const l of ['ja', 'ko', 'zh-Hans'] as const) {
      await loadLocale(l)
      setLocale(l)
      assert.equal(daysFor('month', at('2026-11-05T12:00:00Z'), 'UTC'), 5, l)
    }
  } finally { setLocale('en') }
})

test('a grok payer reads "Grok", and the Details table reuses the same labels', () => {
  assert.equal(routeName('grok'), 'Grok')
  const src = fs.readFileSync(new URL('../renderer/src/pages/Usage.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /const PAYERS/)
  assert.match(src, /routeName\(p\)/)
})

test('the unpriced-model note says what happens with Stop at the limit on', () => {
  const src = fs.readFileSync(new URL('../renderer/src/pages/Usage.tsx', import.meta.url), 'utf8')
  assert.match(src, /With Stop at the limit on, they count at a frontier-class estimate against daily limits/)
  assert.doesNotMatch(src, /daily caps only count models with a known price/)
  const es = JSON.parse(fs.readFileSync(new URL('../shared/locales/es.json', import.meta.url), 'utf8')) as Record<string, string>
  assert.ok(es['Some models have no known price: their calls are counted and their cost shows as $0. With Stop at the limit on, they count at a frontier-class estimate against daily limits.'])
  assert.ok(!Object.keys(es).some((k) => k.includes('daily caps only count models')))
})
