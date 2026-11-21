import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keptSessions, mentionRows, sessionToken } from '../renderer/src/plugins/claude-code/tab/mentions'

const sess = [{ id: 's1', title: 'Fix the login bug', engine: 'claude-code' as const }, { id: 's2', title: 'Try the other approach', engine: 'codex' as const }]

test('mentions: files first, sessions in a second group, each group headed once', () => {
  const rows = mentionRows(['a.ts', 'b.ts'], sess)
  assert.deepEqual(rows.map((r) => r.group), ['Files', undefined, 'Sessions', undefined])
  assert.deepEqual(rows.map((r) => r.session), [undefined, undefined, 's1', 's2'])
  assert.equal(rows[2]!.label, '@Fix-the-login-bug')
  assert.equal(rows[2]!.desc, 'Fix the login bug')
})

test('mentions: no files means the sessions group heads the list; neither means nothing', () => {
  assert.deepEqual(mentionRows([], sess).map((r) => r.group), ['Sessions', undefined])
  assert.deepEqual(mentionRows(['a.ts'], []).map((r) => r.group), ['Files'])
  assert.deepEqual(mentionRows([], []), [])
})

test('mentions: a token has no spaces or @, and a mention deleted from the text is not sent', () => {
  assert.equal(sessionToken('  a  b@c '), 'a-bc')
  assert.equal(sessionToken('   '), 'session')
  const picked = [{ id: 's1', token: sessionToken(sess[0]!.title) }, { id: 's2', token: sessionToken(sess[1]!.title) }]
  assert.deepEqual(keptSessions('look at @Fix-the-login-bug please', picked), ['s1'])
  assert.deepEqual(keptSessions('nothing', picked), [])
  assert.deepEqual(keptSessions('@Fix-the-login-bug @Fix-the-login-bug', [picked[0]!, picked[0]!]), ['s1'])
})
