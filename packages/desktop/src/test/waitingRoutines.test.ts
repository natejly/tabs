import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PendingApproval } from '@boathouse/protocol'
import { emptyCopy, waitingItems } from '../renderer/src/plugins/waiting/waiting'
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

test('waiting list: a row carries what will run, once, and an ask that was cut is only opened', () => {
  const row = (o: Partial<PendingApproval>) => { const { what, detail, inline } = waitingItems([ask('a', 'bot1', NOW, { inline: true, ...o })], [{ id: 'bot1', name: 'Bot 01' }], NOW)[0]!; return { what, detail, inline } }
  assert.deepEqual(row({ title: 'Run a command', summary: '$ python reconcile.py', command: 'python reconcile.py' }), { what: 'Run a command', detail: 'python reconcile.py', inline: true })
  assert.equal(row({ intent: 'Run 2 commands: a, b', summary: '$ a', detail: 'a\nb' }).detail, 'a\nb', 'a "$" summary holds only the first line')
  assert.equal(row({ intent: 'Reply to Sam', summary: 'Email sam@example.com: Dates', detail: 'To: sam@example.com' }).detail, 'Email sam@example.com: Dates')
  assert.equal(row({ intent: 'Write notes.md', summary: 'Write notes.md' }).detail, undefined, 'nothing is said twice')
  assert.equal(row({ title: 'Run a command', command: 'python', detailCut: true }).inline, false)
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
  assert.equal(finishedToast('Brief', run({ status: 'skipped', summary: 'computer time for today is used up' })).text, 'Brief was skipped: computer time for today is used up')
})
