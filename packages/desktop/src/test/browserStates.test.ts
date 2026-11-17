import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PendingApproval } from '@boathouse/protocol'
import { browserStatesNow, busy, clearDone, clearUnread, draftEdits, draftOf, ended, markChanged, markFinished, pendingFor, resetBrowserStates, wantsTo } from '../renderer/src/lib/browserStates'

const peek = (): { done: string[]; unread: string[] } => { const s = browserStatesNow(); return { done: Object.keys(s.done), unread: Object.keys(s.unread) } }
const pend = (o: Partial<PendingApproval>): PendingApproval => ({ approvalId: 'a', agentId: 'k', botId: 'k', toolName: 'boathouse_browser', surface: 'browser' as never, title: 'Click Add to cart', summary: '', createdAt: 1, href: '', inline: true, actionHash: 'h', ...o })

test('a run that ends on a tab: Done, and Unread unless that tab is in front; opening clears Unread, Keep tab clears Done', () => {
  resetBrowserStates()
  assert.equal(ended('working', 'idle'), true); assert.equal(ended('working', 'waiting'), false); assert.equal(ended('idle', 'idle'), false); assert.equal(busy('thinking'), true)
  markFinished('t1', 't1')
  assert.deepEqual(peek(), { done: ['t1'], unread: [] })
  markFinished('t2', 't1')
  assert.deepEqual(peek(), { done: ['t1', 't2'], unread: ['t2'] })
  clearUnread('t2'); clearDone('t1')
  assert.deepEqual(peek(), { done: ['t2'], unread: [] })
  markChanged('t3', 't1'); markChanged('t1', 't1')
  assert.deepEqual(peek().unread, ['t3'], 'a page that changes in front is not unread')
  resetBrowserStates()
})
test('the bar: the oldest approval of this Bot, "wants to ..." in plain words', () => {
  const l = [pend({ approvalId: 'b', createdAt: 5 }), pend({ approvalId: 'a', createdAt: 2 }), pend({ approvalId: 'c', agentId: 'other', createdAt: 1 })]
  assert.equal(pendingFor(l, 'k')?.approvalId, 'a')
  assert.equal(pendingFor(l, 'nobody'), undefined)
  assert.equal(wantsTo(pend({ title: 'Click Add to cart' })), 'click Add to cart')
  assert.equal(wantsTo(pend({ intent: 'Sign in to the airline account.', title: 'x' })), 'sign in to the airline account')
  assert.equal(wantsTo(pend({ title: 'GitHub' })), 'GitHub', 'a name keeps its capital')
})
test('a draft only where the approval already carries the text; edits are the changed body', () => {
  assert.equal(draftOf(undefined), null)
  assert.equal(draftOf({ review: { type: 'google.eventReview', data: { proposed: {} } } }), null, 'other previews are not drafts')
  assert.equal(draftOf({ review: { type: 'google.compose', data: { to: ['a@b.co'], subject: 'Hi', body: '  ' } } }), null)
  const d = draftOf({ review: { type: 'google.compose', data: { to: ['a@b.co'], subject: 'Hi', body: 'Dear team' } } })!
  assert.deepEqual([d.to, d.subject, d.body], [['a@b.co'], 'Hi', 'Dear team'])
  assert.deepEqual(draftEdits(d, 'Dear team'), {})
  assert.deepEqual(draftEdits(d, 'Dear all'), { body: 'Dear all' })
})
