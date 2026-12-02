import assert from 'node:assert/strict'
import test from 'node:test'
import { rankAgents, roleMatch } from '../renderer/src/lib/groupEntries'
import { roleFields } from '../renderer/src/lib/botIdForm'
import { bladeFor, COLORS, lum, patternInk } from '../renderer/src/lib/bean'

const bots = [
  { name: 'Inbox', kind: 'bot' as const, role: 'Mail triage' },
  { name: 'Mailer', kind: 'bot' as const, role: 'Drafts replies' },
  { name: 'Scout', kind: 'bot' as const, role: 'Web research' },
  { name: 'Crew', kind: 'room' as const },
]

test('rankAgents: role words match, name matches rank above role matches', () => {
  assert.deepEqual(rankAgents('research', bots).map((b) => b.name), ['Scout'])
  assert.deepEqual(rankAgents('mail', bots).map((b) => b.name), ['Mailer', 'Inbox'])
})

test('rankAgents: a role word hit loses to a name hit', () => {
  const list = [{ name: 'Zed', kind: 'bot' as const, role: 'Scout notes' }, { name: 'Scout', kind: 'bot' as const, role: 'Web' }]
  assert.deepEqual(rankAgents('scout', list).map((b) => b.name), ['Scout', 'Zed'])
})

test('rankAgents: empty query keeps order, bots before rooms; no role means no role match', () => {
  assert.deepEqual(rankAgents('', bots).map((b) => b.name), ['Inbox', 'Mailer', 'Scout', 'Crew'])
  assert.deepEqual(rankAgents('zzz', bots), [])
})

test('roleMatch: every query word must start a role word', () => {
  assert.ok(roleMatch('mail cal', 'Mail & calendar'))
  assert.ok(!roleMatch('mail tax', 'Mail & calendar'))
  assert.ok(!roleMatch('', 'Mail'))
  assert.ok(!roleMatch('mail', undefined))
})

test('roleFields: owner edits stick, regenerate and empty go back to auto, creation keeps the suggestion as auto', () => {
  assert.deepEqual(roleFields({ value: ' Tax helper ', owner: true, regen: false, creating: false }), { role: 'Tax helper', roleBy: 'owner' })
  assert.deepEqual(roleFields({ value: '', owner: false, regen: true, creating: false }), { role: '', roleBy: 'auto' })
  assert.deepEqual(roleFields({ value: '', owner: true, regen: false, creating: true }), { role: '', roleBy: 'auto' })
  assert.deepEqual(roleFields({ value: 'Mail triage', owner: false, regen: false, creating: true }), { role: 'Mail triage', roleBy: 'auto' })
  assert.deepEqual(roleFields({ value: '', owner: false, regen: false, creating: false }), {})
})

test('bladeFor exposes the pattern, solid by default and for unknown values', () => {
  assert.equal(bladeFor({ id: 'a', color: COLORS.sky, blade: 'hoops' }).pattern, 'hoops')
  assert.equal(bladeFor({ id: 'a', color: COLORS.sky }).pattern, 'solid')
  assert.equal(bladeFor({ id: 'a', blade: 'plaid' }).pattern, 'solid')
})

test('pattern ink differs visibly from every fill', () => {
  for (const hex of Object.values(COLORS)) {
    const [x, y] = [lum(hex), lum(patternInk(hex))].sort((p, q) => q - p)
    assert.ok((x + 0.05) / (y + 0.05) >= 1.3, hex)
  }
})
