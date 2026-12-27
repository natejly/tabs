import assert from 'node:assert/strict'
import { mock, test, type TestContext } from 'node:test'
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

/** Follows one click on a mock clock: `log(n)` is the run log before the click (0) and at each look after it. Returns the toast and the looks it took. Give each test its own summary: a repeated toast is dropped. */
async function click(t: TestContext, log: (look: number, clickedAt: number) => RoutineRun[]): Promise<{ toast: string; looks: number }> {
  const at = Date.now()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: at })
  const shown: unknown[] = []
  for (const kind of ['info', 'success'] as const) t.mock.method(sileo, kind, (o: unknown) => { shown.push(o); return '' })
  let looks = -1
  t.mock.method(api, 'runRoutine', async () => {})
  t.mock.method(api, 'routineRuns', async () => log(++looks, at))
  let over = false
  const followed = runRoutineNow({ id: 'r', name: 'Brief', agentId: 'a' }, { open: () => {}, onError: (e) => assert.fail(String(e)) }).finally(() => { over = true })
  while (!over) { await new Promise((res) => setImmediate(res)); if (!over) t.mock.timers.tick(1500) }
  await followed
  assert.equal(shown.length, 1)
  return { toast: JSON.stringify(shown[0], (k, v) => (k === '_owner' || k === '_store' ? undefined : v)), looks }
}

test('Run now while a run that began just before the click is going: the toast waits for the click\'s own run', async (t) => {
  const { toast, looks } = await click(t, (look, at) => {
    const cron = run('cron', at - 2000, look < 2 ? 'running' : 'ok', 'cron result')
    return look < 2 ? [cron] : [run('mine', at + 3000, look < 3 ? 'running' : 'ok', 'my result'), cron]
  })
  assert.match(toast, /my result/)
  assert.equal(looks, 3)
})

test('Run now behind a long run: a queued run is not one that did not start', async (t) => {
  const { toast } = await click(t, (look, at) => {
    const cron = run('cron', at - 60_000, look < 30 ? 'running' : 'ok', 'cron result')
    return look < 30 ? [cron] : [run('mine', at + 45_000, 'ok', 'queued result'), cron]
  })
  assert.match(toast, /queued result/)
})

test('Run now behind a run that ends without ours starting: says so 10 s after that end', async (t) => {
  const { toast, looks } = await click(t, (look, at) => [run('cron', at - 2000, look < 20 ? 'running' : 'ok', 'cron result')])
  assert.match(toast, /did not start/)
  assert.equal(looks, 26)
})
