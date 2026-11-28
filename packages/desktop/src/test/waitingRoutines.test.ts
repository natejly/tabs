import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PendingApproval } from '@boathouse/protocol'
import { emptyCopy, freshAsks, waitingItems, waitingToast } from '../renderer/src/plugins/waiting/waiting'
import { finishedToast, runLine, runSince, type RoutineRun } from '../renderer/src/plugins/routines/runs'

const ask = (id: string, botId: string, createdAt: number, o: Partial<PendingApproval> = {}) => ({ approvalId: id, agentId: botId, botId, title: `Send ${id}`, createdAt, ...o }) as PendingApproval
const NOW = 1_000_000

test('waiting list: oldest first, names the Bot, prefers the plain-English intent, drops deleted Bots', () => {
  const items = waitingItems(
    [ask('b', 'bot2', NOW - 60_000 * 5, { intent: 'Reply to Sam' }), ask('a', 'bot1', NOW - 60_000 * 30), ask('x', 'gone', NOW - 1)],
    [{ id: 'bot1', name: 'Bot 01' }, { id: 'bot2', name: 'Bot 02' }], NOW)
  assert.deepEqual(items.map((i) => [i.id, i.botName, i.what]), [['a', 'Bot 01', 'Send a'], ['b', 'Bot 02', 'Reply to Sam']])
  assert.ok(items[0]!.age.length > 0)
})

test('fresh asks: the first look only records; later new asks from other Bots toast once', () => {
  const a = ask('a', 'bot1', 1), b = ask('b', 'bot2', 2)
  const first = freshAsks([a], null, 'bot2')
  assert.deepEqual(first.toast, [])
  const second = freshAsks([a, b], first.next, 'bot1')
  assert.deepEqual(second.toast.map((p) => p.approvalId), ['b']) // a was seen
  assert.deepEqual(freshAsks([a, b], second.next, 'bot1').toast, [])
  assert.deepEqual(freshAsks([a, b, ask('c', 'bot1', 3)], second.next, 'bot1').toast, []) // the Bot you are looking at already shows its card
})

test('Details empty state never says "Nothing running" while a Bot waits', () => {
  assert.equal(emptyCopy(true).title, 'Waiting for you')
  assert.equal(emptyCopy(false).title, 'Nothing running')
})

const run = (o: Partial<RoutineRun>): RoutineRun => ({ id: 'r', startedAt: NOW, status: 'ok', ...o })

test('run lines and Run now follow-up', () => {
  assert.match(runLine(run({ status: 'failed', summary: 'Quota hit' }), NOW), /^Failed · .* · Quota hit$/)
  assert.equal(runSince([run({ startedAt: NOW - 60_000 })], NOW), undefined)
  assert.equal(runSince([run({ startedAt: NOW + 100 })], NOW)?.status, 'ok')
  assert.equal(finishedToast('Brief', run({})).text, 'Brief ran')
  assert.equal(finishedToast('Brief', run({ status: 'failed', summary: 'boom' })).text, 'Brief failed: boom')
  assert.equal(finishedToast('Brief', run({ status: 'skipped', summary: 'spending cap reached' })).text, 'Brief was skipped: spending cap reached')
})

test('toast for asks that arrive together: one ask names its Bot, several group into "N Bots need you"', () => {
  assert.deepEqual(waitingToast([{ botName: 'Bot 01', what: 'Write fa.txt' }]), { title: 'Bot 01 needs you', description: 'Write fa.txt' })
  const five = ['01', '02', '03', '04', '05'].map((n) => ({ botName: `Bot ${n}`, what: 'Edit app.ts' }))
  assert.deepEqual(waitingToast(five.slice(0, 3)), { title: '3 Bots need you', description: 'Bot 01, Bot 02, Bot 03' })
  assert.deepEqual(waitingToast(five), { title: '5 Bots need you', description: 'Bot 01, Bot 02, Bot 03 and 2 more' })
  assert.deepEqual(waitingToast([five[0]!, five[0]!]), { title: 'Bot 01 needs you', description: '2 things to approve' })
})

test('waiting items carry inline and the action hash for in-place answers', () => {
  const [i] = waitingItems([ask('a', 'bot1', 1, { inline: true, actionHash: 'h1' })], [{ id: 'bot1', name: 'Bot 01' }], NOW)
  assert.equal(i!.inline, true)
  assert.equal(i!.actionHash, 'h1')
})
