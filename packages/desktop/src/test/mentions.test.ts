import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyMention, chipsFor, mentionOptions, mentionQuery, tokenizeMentions } from '../renderer/src/lib/mentions'

const bots = [{ id: 'b1', name: 'Budget' }, { id: 'b2', name: 'Planner' }, { id: 'b3', name: 'Old Budget', archived: true }, { id: 'b4', name: 'Mail Bot' }]
const crews = [{ id: 'c1', name: 'Money' }, { id: 'c2', name: 'Trip' }]

test('mentionQuery: start, after space/newline, not inside an email', () => {
  assert.deepEqual(mentionQuery('@bu', 3), { start: 0, query: 'bu' })
  assert.deepEqual(mentionQuery('hi @', 4), { start: 3, query: '' })
  assert.deepEqual(mentionQuery('hi\n@pl', 6), { start: 3, query: 'pl' })
  assert.equal(mentionQuery('a@b', 3), null)
  assert.equal(mentionQuery('hi @bu there', 12), null) // caret after a space
  assert.deepEqual(mentionQuery('hi @bu there', 6), { start: 3, query: 'bu' }) // caret mid-text
  assert.equal(mentionQuery('hello', 5), null)
})

test('mentionOptions: filters self, archived; ranks prefix over word over contains', () => {
  assert.deepEqual(mentionOptions(bots, crews, '', { self: 'b1' }).map((o) => o.name), ['Planner', 'Mail Bot', 'Money', 'Trip'])
  assert.deepEqual(mentionOptions(bots, crews, 'bo').map((o) => o.name), ['Mail Bot']) // word start
  assert.deepEqual(mentionOptions(bots, [{ id: 'c3', name: 'Gadget' }], 'ad').map((o) => o.name), ['Gadget']) // contains
  assert.deepEqual(mentionOptions(bots, crews, 'M').map((o) => o.name), ['Mail Bot', 'Money']) // prefix, original order
  assert.deepEqual(mentionOptions(bots, crews, 'mailb').map((o) => o.name), ['Mail Bot']) // spaces ignored
  assert.deepEqual(mentionOptions(bots, crews, 'zzz'), [])
})

test('mentionOptions: @everyone only in a crew thread, which also drops itself and non-members', () => {
  assert.ok(!mentionOptions(bots, crews, '').some((o) => o.kind === 'everyone'))
  const inCrew = mentionOptions(bots, crews, '', { self: 'c1', crewId: 'c1', memberIds: ['b1', 'b2'] })
  assert.deepEqual(inCrew.map((o) => `${o.kind}:${o.name}`), ['everyone:everyone', 'bot:Budget', 'bot:Planner', 'crew:Trip'])
  assert.deepEqual(mentionOptions(bots, crews, 'eve', { crewId: 'c1' }).map((o) => o.kind), ['everyone'])
})

test('applyMention inserts "@Name " and returns the chip', () => {
  const r = applyMention('ask @bu please', 7, { kind: 'bot', id: 'b1', name: 'Budget' })
  assert.equal(r.text, 'ask @Budget  please')
  assert.equal(r.caret, 'ask @Budget '.length)
  assert.deepEqual(r.chip, { type: 'mention', id: 'b1', name: 'Budget' })
  assert.equal(applyMention('@', 1, { kind: 'everyone', id: 'everyone', name: 'everyone' }).text, '@everyone ')
})

test('chipsFor drops chips whose @Name was deleted, and duplicates', () => {
  const chips = [{ type: 'mention' as const, id: 'b1', name: 'Budget' }, { type: 'mention' as const, id: 'b2', name: 'Planner' }, { type: 'mention' as const, id: 'b1', name: 'Budget' }]
  assert.deepEqual(chipsFor('hey @budget and @Plan', chips).map((c) => c.id), ['b1']) // @Plan is not @Planner
  assert.deepEqual(chipsFor('no mentions', chips), [])
  assert.deepEqual(chipsFor('@Planner!', chips).map((c) => c.id), ['b2'])
})

test('tokenizeMentions: longest name first, whole word, case-insensitive, not emails', () => {
  assert.deepEqual(tokenizeMentions('hi @budget, ok', ['Budget']), [{ text: 'hi ' }, { mention: 'Budget' }, { text: ', ok' }])
  assert.deepEqual(tokenizeMentions('@Mail Bot go', ['Mail', 'Mail Bot']), [{ mention: 'Mail Bot' }, { text: ' go' }])
  assert.deepEqual(tokenizeMentions('@Budgeting', ['Budget']), [{ text: '@Budgeting' }])
  assert.deepEqual(tokenizeMentions('me@Budget.com', ['Budget']), [{ text: 'me@Budget.com' }])
  assert.deepEqual(tokenizeMentions('@everyone listen', []), [{ mention: 'everyone' }, { text: ' listen' }])
  assert.deepEqual(tokenizeMentions('a (C++) @C++', ['C++']), [{ text: 'a (C++) ' }, { mention: 'C++' }])
  assert.deepEqual(tokenizeMentions('plain', ['Budget']), [{ text: 'plain' }])
})

import { keptModels, keptPrs, mentionRows as codeRows, prAt } from '../renderer/src/plugins/claude-code/tab/mentions'
test('coding @ list: models group; # trigger; kept mentions', () => {
  assert.equal(codeRows([], [], [{ id: 'opus', label: 'Opus', engine: 'claude-code' }])[0]!.group, 'Models')
  assert.deepEqual(prAt('see #1', 6), { start: 4, query: '1' })
  assert.equal(prAt('a#1', 3), undefined)
  assert.deepEqual(keptModels('use @opus now', ['opus', 'gone']), ['opus'])
  assert.deepEqual(keptModels('@gpt-5.1 x', ['gpt-5.1']), ['gpt-5.1'])
  assert.deepEqual(keptPrs('fix #12 and #3', [12, 1, 3]), [12, 3])
})

import { chatLinkId } from '../renderer/src/plugins/claude-code/tab/mentions'
test('coding @ list: projects and computers groups, snapshot sessions, pasted chat link', () => {
  const rows = codeRows([], [{ id: 's1', title: 'Fix login', engine: 'claude-code', snapshot: 'Studio' }], [], [{ id: 'r1', label: 'api', path: '/Users/me/api' }], [{ id: 'm1', label: 'Studio Mac' }])
  assert.deepEqual(rows.map((r) => r.group), ['Coding', 'Projects', 'Computers'])
  assert.equal(rows[1]!.label, '/Users/me/api')
  assert.equal(rows[2]!.label, '@Studio-Mac')
  assert.match(rows[0]!.desc ?? '', /snapshot from Studio/)
  assert.equal(chatLinkId(' boathouse://chat/ab-12 '), 'ab-12')
  assert.equal(chatLinkId('https://x.y/chat/ab'), undefined)
})
