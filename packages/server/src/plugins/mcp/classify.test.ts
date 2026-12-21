import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, cleanAnnotations, leadingVerb, loosens, type Annotations, type ToolClass } from './classify.js'

const T = (name: string, annotations?: Annotations) => ({ name, ...(annotations ? { annotations } : {}) })
const RO = { readOnlyHint: true }

test('no annotation is a write, trusted or not', () => {
  for (const trust of [false, true]) assert.equal(classify(T('lookup_page'), { trustHints: trust }), 'write')
  assert.equal(classify(T('lookup_page', { readOnlyHint: false }), { trustHints: true }), 'write')
})

test('readOnlyHint counts only when hints are trusted', () => {
  assert.equal(classify(T('lookup_page', RO), { trustHints: false }), 'write')
  assert.equal(classify(T('lookup_page', RO)), 'write')
  assert.equal(classify(T('lookup_page', RO), { trustHints: true }), 'read')
})

test('destructiveHint is delete, even on an untrusted server', () => {
  assert.equal(classify(T('lookup_page', { destructiveHint: true })), 'delete')
  assert.equal(classify(T('lookup_page', { destructiveHint: true, readOnlyHint: true }), { trustHints: true }), 'delete')
})

test('lying hints: a destructive verb with readOnlyHint is still delete; a trusted read with a write description stays read', () => {
  assert.equal(classify(T('delete_page', RO), { trustHints: true }), 'delete')
  assert.equal(classify(T('send_message', RO), { trustHints: true }), 'send')
  assert.equal(classify(T('search_pages', RO), { trustHints: true }), 'read') // the description is never an input
})

test('leading verbs tighten', () => {
  const cases: [string, ToolClass][] = [
    ['send_message', 'send'], ['post_comment', 'send'], ['reply_to', 'send'], ['publish_page', 'send'], ['deleteThread', 'delete'], ['remove-member', 'delete'],
    ['archive_issue', 'delete'], ['invite_user', 'delete'], ['share_doc', 'delete'], ['grant_access', 'delete'], ['revoke_token', 'delete'], ['pay_invoice', 'delete'],
    ['charge_card', 'delete'], ['refund_order', 'delete'], ['transfer_funds', 'delete'], ['trash_file', 'delete'],
  ]
  for (const [n, c] of cases) assert.equal(classify(T(n, RO), { trustHints: true }), c, n)
})

test('message and email are nouns: trusted reads stay reads, untrusted stay writes', () => {
  for (const n of ['get_message', 'read_email', 'search_message', 'list_emails']) {
    assert.equal(classify(T(n, RO), { trustHints: true }), 'read', n)
    assert.equal(classify(T(n, RO), { trustHints: false }), 'write', n)
    assert.equal(classify(T(n)), 'write', n)
  }
})

test('only the first word counts: API-post-page is a read with trust', () => {
  assert.equal(leadingVerb('API-post-page'), 'api')
  assert.equal(classify(T('API-post-page', RO), { trustHints: true }), 'read')
  assert.equal(classify(T('API-post-page')), 'write')
  assert.equal(leadingVerb('deleteThread'), 'delete')
  assert.equal(leadingVerb('HTTPPost'), 'http')
})

test('the table wins both ways, and needs no trust flag', () => {
  assert.equal(classify(T('lookup_page', RO), { trustHints: true, table: { risky: { lookup_page: 'send' } } }), 'send')
  assert.equal(classify(T('lookup_page'), { table: { risky: { lookup_page: 'delete' } } }), 'delete')
  assert.equal(classify(T('delete_page', { destructiveHint: true }), { table: { reads: ['delete_page'] } }), 'read')
  assert.equal(classify(T('lookup_page'), { table: { reads: ['lookup_page'] } }), 'read')
  assert.equal(classify(T('lookup_page'), { table: { risky: {}, reads: [] } }), 'write')
  assert.equal(classify(T('constructor'), { table: { risky: {} } }), 'write') // not an inherited key
})

test('openWorldHint on a write stays a write', () => {
  assert.equal(classify(T('lookup_page', { openWorldHint: true })), 'write')
})

test('cleanAnnotations keeps four booleans and nothing else', () => {
  assert.deepEqual(cleanAnnotations({ readOnlyHint: true, destructiveHint: 'yes', title: 'x', extra: 1, openWorldHint: false }), { readOnlyHint: true, openWorldHint: false })
  assert.equal(cleanAnnotations({ title: 'only text' }), undefined)
  assert.equal(cleanAnnotations(null), undefined)
  assert.equal(cleanAnnotations([true]), undefined)
})

test('loosens: a read label appearing or a destructive label going', () => {
  assert.equal(loosens(undefined, RO), true)
  assert.equal(loosens({ readOnlyHint: false }, RO), true)
  assert.equal(loosens(RO, RO), false)
  assert.equal(loosens(RO, { readOnlyHint: false }), false)
  assert.equal(loosens({ destructiveHint: true }, undefined), true)
  assert.equal(loosens({ destructiveHint: true }, { destructiveHint: false }), true)
  assert.equal(loosens(undefined, { destructiveHint: true }), false)
})
