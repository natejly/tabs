import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatSize, fromInDetail, matchAccount, addRecipients, applyFormat, editedInputOf, fromDraft, fromToolInput, harvestContacts, heldView, isValidEmail, plainAddress, recipientError, removesLast, shouldCommit, splitRecipients, suggest, toSaveInput, toToolInput } from '../renderer/src/lib/composer'

test('plainAddress and splitRecipients: paste forms', () => {
  assert.equal(plainAddress('Ann Lee <ann@x.co>'), 'ann@x.co')
  assert.equal(plainAddress('"Lee, Ann" <ann@x.co>'), 'ann@x.co')
  assert.deepEqual(splitRecipients('a@x.co, b@x.co; c@x.co\nd@x.co e@x.co'), ['a@x.co', 'b@x.co', 'c@x.co', 'd@x.co', 'e@x.co'])
  assert.deepEqual(splitRecipients('Ann Lee <ann@x.co>, Bob <bob@x.co> cy@x.co'), ['ann@x.co', 'bob@x.co', 'cy@x.co'])
  assert.deepEqual(splitRecipients('  ,; '), [])
})

test('addRecipients: dedupe case-insensitively, cap at 20, keep invalid ones for error chips', () => {
  const r = addRecipients(['A@x.co'], 'a@x.co, b@x.co, nope')
  assert.deepEqual(r.chips, ['A@x.co', 'b@x.co', 'nope']); assert.equal(r.dupes, 1); assert.equal(r.added, 2)
  const many = Array.from({ length: 25 }, (_, i) => `u${i}@x.co`).join(',')
  const m = addRecipients([], many)
  assert.equal(m.chips.length, 20); assert.equal(m.overflow, 5)
})

test('chip commit rules', () => {
  for (const k of ['Enter', ',', ';', ' ']) assert.equal(shouldCommit(k, 'a@x.co'), true)
  assert.equal(shouldCommit('Enter', '  '), false)
  assert.equal(shouldCommit('a', 'a@x'), false)
  assert.equal(removesLast('Backspace', '', 2), true)
  assert.equal(removesLast('Backspace', 'x', 2), false)
  assert.equal(removesLast('Backspace', '', 0), false)
})

test('validation blocks Send with a message', () => {
  assert.ok(isValidEmail('a.b+c@x.co')); assert.ok(!isValidEmail('a@b')); assert.ok(!isValidEmail('nope'))
  const base = { to: ['a@x.co'], cc: [], bcc: [] }
  assert.equal(recipientError(base), null)
  assert.match(recipientError({ ...base, to: [] })!, /at least one/)
  assert.match(recipientError({ ...base, cc: ['bad'] })!, /bad/)
})

test('suggestions come from harvested contacts', () => {
  const pool = harvestContacts([{ from: { email: 'Ann@x.co' }, to: ['me@x.co', 'bob@y.co'] }, { from: { email: 'ann@x.co' } }, null], ['me@x.co'])
  assert.deepEqual(pool, ['Ann@x.co', 'bob@y.co'])
  assert.deepEqual(suggest(pool, 'an', []), ['Ann@x.co'])
  assert.deepEqual(suggest(pool, 'an', ['ann@x.co']), [])
  assert.deepEqual(suggest(pool, '', []), [])
})

test('toolbar: bold, italic, link, list', () => {
  assert.deepEqual(applyFormat('hello world', 6, 11, 'bold'), { value: 'hello **world**', start: 8, end: 13 })
  assert.deepEqual(applyFormat('hello', 5, 5, 'italic'), { value: 'hello**', start: 6, end: 6 })
  assert.deepEqual(applyFormat('**hi**', 0, 6, 'bold'), { value: 'hi', start: 0, end: 2 })
  const l = applyFormat('see docs', 4, 8, 'link')
  assert.equal(l.value, 'see [docs](https://)'); assert.equal(l.value.slice(l.start, l.end), 'https://')
  assert.equal(applyFormat('', 0, 0, 'link').value, '[link text](https://)')
  assert.equal(applyFormat('a\nb\nc', 0, 3, 'list').value, '- a\n- b\nc')
  assert.equal(applyFormat('- a\n- b', 0, 7, 'list').value, 'a\nb')
  assert.equal(applyFormat('x\ny', 2, 2, 'list').value, 'x\n- y')
})

const input = { to: 'a@x.co, b@x.co', subject: 'Hi', body: 'Yo', threadId: 't1' }
test('tool input mapping and diff: unchanged sends no editedInput', () => {
  const init = fromToolInput(input, 'me@x.co')
  assert.deepEqual(init.to, ['a@x.co', 'b@x.co']); assert.equal(init.account, 'me@x.co')
  assert.equal(editedInputOf(input, init, { ...init }, 'me@x.co'), undefined)
  const next = { ...init, to: ['a@x.co'], cc: ['c@x.co'], body: 'Yo!' }
  assert.deepEqual(editedInputOf(input, init, next, 'me@x.co'), { to: 'a@x.co', cc: 'c@x.co', subject: 'Hi', body: 'Yo!', threadId: 't1' })
  const from = { ...init, account: 'other@x.co' }
  assert.equal(editedInputOf(input, init, from, 'me@x.co')!.account, 'other@x.co')
  // clearing cc removes the key; original account is kept
  assert.deepEqual(toToolInput({ ...input, cc: 'z@x.co', account: 'work' }, { ...init, cc: [], account: 'work' }, 'work'), { ...input, to: 'a@x.co, b@x.co', account: 'work' })
})

test('draft card mapping and save input', () => {
  const s = fromDraft({ to: ['a@x.co'], subject: 'S', body: 'B', account: { email: 'me@x.co' } })
  assert.deepEqual(s, { account: 'me@x.co', to: ['a@x.co'], cc: [], bcc: [], subject: 'S', body: 'B' })
  assert.equal('account' in toSaveInput(s, s), false)
  assert.equal(toSaveInput({ ...s, account: 'o@x.co', cc: ['c@x.co'] }, s).account, 'o@x.co')
  assert.equal(toSaveInput({ ...s, cc: ['c@x.co', 'd@x.co'] }, s).cc, 'c@x.co, d@x.co')
})

test('held card: which controls show per status', () => {
  const now = 1000
  assert.deepEqual([true, true, true], (({ sendNow, undo, edit }) => [sendNow, undo, edit])(heldView({ status: 'held', dueAt: 5000 }, now)))
  assert.equal(heldView({ status: 'held', dueAt: 500 }, now).undo, false) // sending
  assert.equal(heldView({ status: 'sent', dueAt: 0, url: 'https://mail.google.com/x' }, now).sentLink, true)
  assert.equal(heldView({ status: 'sent', dueAt: 0 }, now).sentLink, false) // hold Off without a url
  assert.equal(heldView({ status: 'cancelled', dueAt: 0 }, now).pulledBack, true)
  assert.equal(heldView({ status: 'failed', dueAt: 0 }, now).failed, true)
})

test('misc helpers', () => {
  assert.equal(formatSize(500), '500 B'); assert.equal(formatSize(2048), '2 KB'); assert.equal(formatSize(3 * 1024 * 1024), '3.0 MB')
  const accs = [{ id: 'a1', email: 'Me@x.co', label: 'Work' }, { id: 'a2', email: 'o@x.co' }]
  assert.equal(matchAccount(accs, 'work')?.id, 'a1'); assert.equal(matchAccount(accs, 'ME@x.co')?.id, 'a1'); assert.equal(matchAccount(accs, 'a2')?.id, 'a2'); assert.equal(matchAccount(accs, 'zz'), undefined)
  assert.equal(fromInDetail('From: me@x.co\nTo: a@x.co'), 'me@x.co'); assert.equal(fromInDetail('To: a'), '')
})
