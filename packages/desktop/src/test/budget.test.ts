// Spending limits were removed. An old link, id or search for one must say so or land somewhere real, never on an empty place.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, REMOVED_SETTINGS, SETTINGS_REGISTRY, searchRemoved } from '@boathouse/protocol'
import { summarizeAudit, auditCategory } from '../renderer/src/lib/audit'
import { botTabOf } from '../renderer/src/lib/nav'
import { mergeSettingsPatch } from '../renderer/src/lib/settingsPatch'

test('searching for a spending limit answers that it was removed; no live row is about one', () => {
  for (const q of ['spending', 'budget', 'daily limit', 'limit', 'hard stop', 'cost cap']) assert.ok(searchRemoved(q).some((r) => r === REMOVED_SETTINGS[0]), q)
  assert.equal(REMOVED_SETTINGS[0]!.label, 'Spending limits')
  const live = SETTINGS_REGISTRY.filter((x) => /spend|\bcap\b|budget|dollar|usd/i.test(`${x.id} ${x.label}`))
  assert.deepEqual(live.map((x) => x.id), [])
})

test('the old Spending tab link opens the Bot itself', () => {
  assert.equal(botTabOf('bot:spending'), 'general')
})

test('activity rows from before still read well', () => {
  const ev = { kind: 'budget_refusal', data: { message: 'Daily spend limit reached ($6.00 of $5.00).' } }
  assert.equal(auditCategory(ev.kind), 'budget')
  assert.equal(summarizeAudit(ev), 'Daily spend limit reached ($6.00 of $5.00).')
})

test('the phone alerts switch still lives where phones look for it', () => {
  assert.deepEqual(DEFAULT_SETTINGS.budget, { ntfy: true })
  assert.deepEqual(mergeSettingsPatch(DEFAULT_SETTINGS, { budget: { ntfy: false } }).budget, { ntfy: false })
})

test('the Usage page shows what was used and offers no limit', () => {
  const s = readFileSync(new URL('../renderer/src/pages/Usage.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(s, /patchSettings\(|budget|hardStop|Daily limit|Spending limit/i)
  assert.match(s, /By Bot/)
})
