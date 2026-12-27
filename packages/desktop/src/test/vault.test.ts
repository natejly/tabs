import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EntryBody } from '@boathouse/protocol'
import { approvalOf } from '../renderer/src/lib/vault'
import { askBadge, blankFields, fieldsBody, firstPicks, KIND_FIELDS, keptSecret, logLine, parseSites, SECRET_SAVE_FAILED, shareSite, showFor } from '../renderer/src/plugins/vault/lib'

type Ap = Extract<EntryBody, { kind: 'approval' }>
const ap = (o: Partial<Ap>): Ap => ({ kind: 'approval', approvalId: 'a', toolUseId: 't', surface: 'outbound', title: 'x', summary: '', detail: '', status: 'pending', ...o })

test('a failed save keeps the typed secret', () => {
  assert.equal(keptSecret(false, 's3cret'), 's3cret')
  assert.equal(keptSecret(true, 's3cret'), '')
  assert.match(SECRET_SAVE_FAILED, /Try again/)
})

test('parseSites: hostnames only, deduped', () => {
  assert.deepEqual(parseSites('https://API.github.com/v3, *.example.com  api.github.com'), ['api.github.com', '*.example.com'])
  assert.deepEqual(parseSites(''), [])
})

test('touchid and vault cards hide Always; plain cards keep it', () => {
  assert.equal(approvalOf(ap({ strength: 'touchid' })).canAlways, false)
  assert.equal(approvalOf(ap({ vault: { secret: 'gh' } })).canAlways, false)
  assert.equal(approvalOf(ap({ surface: 'box_shell', grant: true })).canAlways, true)
  assert.equal(approvalOf(ap({ surface: 'box_shell' })).canAlways, false) // forced: the server did not mark it grantable
  assert.equal(approvalOf(ap({ surface: 'outbound', grant: true })).canAlways, true)
  assert.equal(approvalOf(ap({ surface: 'outbound', remember: 'Always allow example.com' })).remember, 'Always allow example.com')
  assert.equal(approvalOf(ap({ surface: 'box_shell', grant: true, remember: 'x' })).canAlways, false)
  assert.equal(approvalOf(ap({ strength: 'touchid', remember: 'x' })).remember, undefined)
  assert.equal(approvalOf(ap({ strength: 'touchid' })).touchid, true)
})

test('askBadge', () => {
  assert.equal(askBadge({ kind: 'card', touchid: true, useWithoutAsking: false }), 'touchid')
  assert.equal(askBadge({ kind: 'api_key', touchid: false, useWithoutAsking: true }), 'free')
  assert.equal(askBadge({ kind: 'api_key', touchid: false, useWithoutAsking: false }), 'ask')
})

test('showFor re-masks after the delay and can be cancelled', () => {
  const seen: (string | null)[] = []
  let fire!: () => void
  const timer = ((f: () => void) => { fire = f; return 0 }) as unknown as typeof setTimeout
  showFor((v) => seen.push(v), 'secret', 10_000, timer)
  assert.deepEqual(seen, ['secret'])
  fire()
  assert.deepEqual(seen, ['secret', null])
})

test('structured kinds: one input per field, empty ones dropped', () => {
  assert.deepEqual(KIND_FIELDS.login!.map((f) => f.key), ['username', 'password', 'url'])
  assert.deepEqual(KIND_FIELDS.card!.filter((f) => f.secret).map((f) => f.key), ['number', 'cvc'])
  assert.equal(KIND_FIELDS.password, undefined)
  assert.deepEqual(fieldsBody({ username: 'n', password: '', url: 'x' }), { username: 'n', url: 'x' })
  assert.equal(fieldsBody({ password: '' }), null)
})

test('replacing a saved login names the saved fields that are blank, so removed', () => {
  const s = { kind: 'login' as const, fields: ['username', 'password'] }
  assert.deepEqual(blankFields(s, 'login', {}), ['Username', 'Password'])
  assert.deepEqual(blankFields(s, 'login', { password: 'new' }), ['Username'], 'the website was never saved, so it is not named')
  assert.deepEqual(blankFields(s, 'login', { username: 'sam', password: 'new' }), [])
  assert.deepEqual(blankFields(s, 'card', {}), [], 'another kind starts over')
  assert.deepEqual(blankFields(undefined, 'login', {}), [], 'a new secret has nothing to lose')
  assert.deepEqual(blankFields({ kind: 'api_key' }, 'api_key', {}), [])
})

test('logLine: names, tool, site and field; never a value', () => {
  assert.equal(logLine({ id: '1', ts: 0, kind: 'vault_use', name: 'github', field: 'password', tool: 'vault_fill', host: 'github.com' }), 'Used github (password) with vault_fill on github.com')
  assert.equal(logLine({ id: '2', ts: 0, kind: 'vault_delete', name: 'old' }), 'Deleted old')
  assert.equal(logLine({ id: '3', ts: 0, kind: 'vault_import', count: 12 }), 'Imported 12 logins')
  assert.equal(logLine({ id: '4', ts: 0, kind: 'vault_import', count: 1 }), 'Imported 1 login')
})

test('CSV import: everything new starts ticked except plain passwords, ones that may be wrong and accounts with two; nothing when it does not fit', () => {
  const l = (i: number, o: { common?: true; clash?: true; coded?: true } = {}) => ({ i, sites: [`s${i}.example`], name: `n${i}`, username: 'sam', ...o })
  const p = (room: number) => ({ logins: [l(0), l(3, { common: true }), l(4), l(5, { clash: true }), l(6, { clash: true }), l(7, { coded: true })], duplicates: 0, changed: [], skipped: 0, archived: 0, room })
  assert.deepEqual([...firstPicks(p(6))], [0, 4])
  assert.deepEqual([...firstPicks(p(5))], [])
})

test('CSV import: two logins for one site are noticed', () => {
  assert.equal(shareSite([{ sites: ['a.example', 'b.example'] }, { sites: ['c.example'] }]), false)
  assert.equal(shareSite([{ sites: ['a.example', 'b.example'] }, { sites: ['b.example'] }]), true)
})
