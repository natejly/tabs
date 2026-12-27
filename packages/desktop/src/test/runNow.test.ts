import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { sileo } from 'sileo'
import { api } from '../renderer/src/api'
import { runRoutineNow } from '../renderer/src/plugins/routines/runNow'
import { runSince, type RoutineRun } from '../renderer/src/plugins/routines/runs'

const NOW = 1_000_000
const run = (id: string, startedAt: number, status: RoutineRun['status'] = 'ok', summary?: string): RoutineRun => ({ id, startedAt, status, ...(summary ? { summary } : {}) })

test('Run now takes the oldest run since the click, not a webhook or cron run that started after it', () => {
  assert.equal(runSince([run('webhook', NOW + 900, 'running'), run('mine', NOW + 100), run('old', NOW - 60_000)], NOW)?.id, 'mine')
})

test('Run now leaves out a run that was over before the click, even within the clock slack', () => {
  const log = [run('mine', NOW + 100, 'running'), run('first', NOW - 2000)]
  assert.equal(runSince(log, NOW, new Set(['first']))?.id, 'mine')
  assert.equal(runSince(log.slice(1), NOW, new Set(['first'])), undefined, 'not logged yet: the click before it is not the answer')
})

test('Run now twice in a row: the second toast is about the second run', async (t) => {
  t.after(() => mock.reset())
  const shown: unknown[] = []
  mock.method(sileo, 'info', (o: { title?: unknown; description?: unknown }) => { shown.push(o); return '' })
  mock.method(sileo, 'success', (o: { title?: unknown }) => { shown.push(o); return '' })
  const first = run('first', Date.now() - 1000, 'ok', 'first')
  const answers = [[first], [first], [run('webhook', Date.now() + 900, 'running'), run('mine', Date.now(), 'ok', 'second'), first]]
  let started = 0
  mock.method(api, 'runRoutine', async () => { started++ })
  mock.method(api, 'routineRuns', async () => answers.shift()!)
  await runRoutineNow({ id: 'r', name: 'Brief', agentId: 'a' }, { open: () => {}, onError: (e) => assert.fail(String(e)) })
  assert.equal(started, 1)
  assert.equal(answers.length, 0)
  assert.equal(shown.length, 1)
  assert.match(JSON.stringify(shown[0], (k, v) => (k === '_owner' || k === '_store' ? undefined : v)), /second/)
})
