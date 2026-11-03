import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderers as google } from '../renderer/src/plugins/google/widgets'
import { AccountChip } from '../renderer/src/plugins/google/accounts'
import { ACCOUNT_COLORS, colorVar, botsUsing, composeKey, connectLabels, defaultChoices, googleClientError, parseKey, toggleAllowed } from '../renderer/src/plugins/google/accountsLib'

const chip = (a: object | null | undefined) => renderToStaticMarkup(createElement(AccountChip, { account: a as never }))

test('AccountChip: color dot, email, label first, accessible name, nothing without an email', () => {
  const plain = chip({ id: 'a', email: 'me@x.co', color: 'teal' })
  assert.match(plain, /me@x\.co/); assert.match(plain, /var\(--gc-teal\)/); assert.match(plain, /aria-label="Google account me@x\.co"/)
  const labelled = chip({ id: 'a', email: 'me@x.co', label: 'Work', color: 'blue' })
  assert.match(labelled, /<strong>Work<\/strong>/); assert.match(labelled, /aria-label="Google account Work \(me@x\.co\)"/)
  assert.equal(chip(undefined), ''); assert.equal(chip({ color: 'red' }), '')
  assert.match(chip({ email: '<b>x</b>@y.co', color: 'red' }), /&lt;b&gt;/)
})

test('unknown colors never reach CSS; every palette color has a token', () => {
  assert.equal(colorVar('red); background:url(x'), 'var(--text-3)')
  for (const c of ACCOUNT_COLORS) assert.equal(colorVar(c), `var(--gc-${c})`)
})

test('trigger key compose and parse round-trip (split on the first @)', () => {
  assert.equal(composeKey('', ''), ''); assert.equal(composeKey('INBOX', ''), 'INBOX')
  assert.equal(composeKey('INBOX', 'acc1'), 'INBOX@acc1'); assert.equal(composeKey('', 'acc1'), '@acc1')
  for (const [k, label, accountId] of [['', '', ''], ['INBOX', 'INBOX', ''], ['INBOX@a1', 'INBOX', 'a1'], ['@a1', '', 'a1'], ['X@a@b', 'X', 'a@b']] as const) {
    assert.deepEqual(parseKey(k), { label, accountId })
  }
  assert.deepEqual(parseKey(undefined), { label: '', accountId: '' })
  assert.equal(composeKey(parseKey('STARRED@z').label, parseKey('STARRED@z').accountId), 'STARRED@z')
})

test('per-Bot allowed list and default choices', () => {
  const ids = ['a', 'b', 'c']
  assert.deepEqual(toggleAllowed(ids, null, 'b', false), ['a', 'c'])
  assert.deepEqual(toggleAllowed(ids, ['a'], 'c', true), ['a', 'c'])
  assert.deepEqual(toggleAllowed(ids, ['a'], 'a', true), ['a'])
  assert.deepEqual(defaultChoices(ids, null), ids)
  assert.deepEqual(defaultChoices(ids, ['c', 'a']), ['a', 'c'])
})

test('Google header buttons are account-aware', () => {
  assert.equal(connectLabels.google!.connect, 'Add account'); assert.equal(connectLabels.google!.disconnect, 'Remove all accounts')
})

test('cards show the account chip only when the data carries one', () => {
  const act = async () => true
  const show = (type: string, data: object) => renderToStaticMarkup(createElement(google[type]!, { data, state: 'active', createdAt: 1, act }))
  const account = { id: 'a1', email: 'me@x.co', label: 'Work', color: 'green' }
  const base: Record<string, object> = {
    'google.email': { from: { email: 's@x.co' }, subject: 'Hi' }, 'google.thread': { subject: 'S', count: 1, messages: [] }, 'google.draft': { to: ['a@b.c'], subject: 'S', body: 'b' },
    'google.event': { title: 'E', start: '2026-10-21T09:00:00Z', end: '2026-10-21T09:30:00Z', attendees: [] }, 'google.agenda': { date: '2026-10-21', events: [] }, 'google.tasks': { title: 'T', tasks: [] },
  }
  for (const [type, d] of Object.entries(base)) {
    if (type === 'google.draft') continue // the draft card's From is the composer's account select, not a chip
    assert.doesNotMatch(show(type, d), /acc-chip/, type)
    assert.match(show(type, { ...d, account }), /acc-chip/, type)
  }
})

test('googleClientError: needs a googleusercontent client ID and a plausible secret', () => {
  const id = '123-abc.apps.googleusercontent.com'
  assert.equal(googleClientError(` ${id} `, ' GOCSPX-abcdefgh '), null)
  assert.match(googleClientError('nope', 'GOCSPX-abcdefgh')!, /client ID/)
  assert.match(googleClientError(id, 'short')!, /client secret/)
  assert.match(googleClientError(id, 'x'.repeat(201))!, /client secret/)
})

test('botsUsing: null allowed means every account; a list needs the id; Bots without prefs count as all', () => {
  assert.deepEqual(botsUsing(['x', 'y', 'z'], { x: { allowed: null }, y: { allowed: ['a'] } }, 'b'), ['x', 'z'])
  assert.deepEqual(botsUsing(['x', 'y'], { x: { allowed: ['b'] }, y: { allowed: [] } }, 'b'), ['x'])
})
