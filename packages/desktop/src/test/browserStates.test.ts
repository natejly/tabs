import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PendingApproval } from '@boathouse/protocol'
import { actionOf, browserStatesNow, staleTabs, busy, refLabels, clearDone, clearUnread, forgetTab, draftEdits, draftOf, ended, markChanged, markFinished, pendingForTab, resetBrowserStates, wantsTo } from '../renderer/src/lib/browserStates'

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
  assert.equal(pendingForTab(l, 'k', undefined, true)?.approvalId, 'a')
  assert.equal(pendingForTab(l, 'nobody', undefined, true), undefined)
  assert.equal(wantsTo(pend({ title: 'Click Add to cart' })), 'click Add to cart')
  assert.equal(wantsTo(pend({ intent: 'Sign in to the airline account.', title: 'x' })), 'sign in to the airline account')
  assert.equal(wantsTo(pend({ title: 'GitHub' })), 'GitHub', 'a name keeps its capital')
  assert.equal(wantsTo(pend({ title: "Use the Bot's browser?" })), null, 'a bare question says nothing about the action')
  assert.equal(wantsTo(pend({ title: "Use the Bot's browser?", intent: 'Click Add to cart on the shop.' })), 'click Add to cart on the shop')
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

test('the approval\'s own action row names the element it will click', () => {
  const labels = refLabels('Shop\nhttp://x/\nsnapshotId: abc\n[e1] button "Add to cart"\n[e2] link "Back"')
  assert.deepEqual(labels, { e1: 'Add to cart', e2: 'Back' })
  assert.deepEqual(actionOf([{ label: 'Action', value: 'Click [e1]' }, { label: 'Site', value: '127.0.0.1' }], labels), { action: 'click Add to cart', site: '127.0.0.1' })
  assert.equal(actionOf([{ label: 'Action', value: 'Click [e9]' }], labels), null, 'an element it cannot name says nothing')
  assert.deepEqual(actionOf([{ label: 'Action', value: 'New tab' }]), { action: 'new tab' })
  assert.equal(actionOf(undefined), null)
})

test('closed tabs leave no Done or Unread mark behind, even one that never reported a page', () => {
  resetBrowserStates()
  markFinished('botweb:k1', null)   // a page that finished but whose address never changed
  markChanged('botweb:k2', 'x')
  markFinished('botweb:k3', 'botweb:k3')
  const stale = staleTabs(browserStatesNow(), new Set(['botweb:k3']))
  assert.deepEqual(stale.sort(), ['botweb:k1', 'botweb:k2'])
  for (const id of stale) forgetTab(id)
  assert.deepEqual(peek().done, ['botweb:k3'])
  assert.deepEqual(peek().unread, [])
})
