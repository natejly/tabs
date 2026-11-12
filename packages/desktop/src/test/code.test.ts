import type { CodeSummary } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCodeStore, pollMs } from '../renderer/src/plugins/claude-code/store'
import { slugBranch, stateLabel } from '../renderer/src/plugins/claude-code/text'
import { COMMANDS } from '../renderer/src/lib/commands'

test('/code is gone: the Coding tab it opened no longer exists', () => {
  assert.equal(COMMANDS.some((x) => x.name === 'code'), false)
})

test('poll interval: 5 s visible, 1.5 s with a code panel open, none while hidden', () => {
  assert.equal(pollMs(true, false), 5000)
  assert.equal(pollMs(true, true), 1500)
  assert.equal(pollMs(false, false), null)
  assert.equal(pollMs(false, true), null)
})

test('store schedules by visibility and panel state, and stops with no subscribers', async () => {
  const sum: CodeSummary = { active: 1, queued: 0, waiting: 0, memoryPct: 30 }
  let visible = true
  let fetches = 0
  const delays: number[] = []
  let pending: (() => void) | undefined
  const store = createCodeStore({
    fetchSummary: async () => { fetches++; return sum },
    visible: () => visible,
    setTimer: (fn, ms) => { delays.push(ms); pending = fn; return delays.length },
    clearTimer: () => { pending = undefined },
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  assert.equal(store.getSnapshot().summary, null)
  const off = store.subscribe(() => {})
  await flush()
  assert.equal(fetches, 1)
  assert.deepEqual(store.getSnapshot().summary, sum)
  assert.deepEqual(delays, [5000])
  store.setPanelOpen(true)
  await flush()
  assert.equal(delays.at(-1), 1500)
  store.setPanelOpen(false)
  assert.equal(delays.at(-1), 5000)
  visible = false
  store.visibilityChanged()
  assert.equal(pending, undefined) // hidden: no timer
  off()
  const n = fetches
  store.setPanelOpen(true)
  await flush()
  assert.equal(fetches, n) // nobody subscribed: nothing polls
})

test('state labels and branch slug', () => {
  assert.equal(stateLabel({ state: 'waiting' }), 'Needs you') // the shared vocabulary
  assert.equal(slugBranch('Add a /hello route!'), 'add-a-hello-route')
  assert.match(slugBranch('x'.repeat(100)), /^[\w.-]{1,64}$/)
  assert.equal(slugBranch('???'), '')
})

test('store: 404/409 clears the summary, network errors keep it', async () => {
  const sum: CodeSummary = { active: 1, queued: 0, waiting: 0, memoryPct: 30 }
  let fail: unknown
  const store = createCodeStore({
    fetchSummary: async () => { if (fail) throw fail; return sum },
    visible: () => true, setTimer: () => 1, clearTimer: () => {},
  })
  const off = store.subscribe(() => {})
  await store.refresh()
  assert.deepEqual(store.getSnapshot().summary, sum)
  fail = new TypeError('fetch failed')
  await store.refresh()
  assert.deepEqual(store.getSnapshot().summary, sum)
  fail = Object.assign(new Error('plugin off'), { status: 409 })
  await store.refresh()
  assert.equal(store.getSnapshot().summary, null)
  off()
})

test('addTool trims, drops blanks and duplicates', async () => {
  const { addTool } = await import('../renderer/src/plugins/claude-code/permissions')
  assert.deepEqual(addTool(['git'], '  pnpm test '), ['git', 'pnpm test'])
  assert.deepEqual(addTool(['git'], 'git'), ['git'])
  assert.deepEqual(addTool(['git'], '   '), ['git'])
})
