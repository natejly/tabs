import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../testutil.js'
import { abortJobs, startJobs } from './jobs.js'
import { log } from '../log.js'
import type { PluginManifest } from './types.js'

const plug = (jobs: NonNullable<PluginManifest['jobs']>): PluginManifest => ({ id: 'jobp', name: 'J', icon: 'x', version: '1.0.0', description: 'j', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, jobs })

test('jobs: runs on tick, skips while halted, aborts on Stop all, survives a throw', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let runs = 0, signal: AbortSignal | undefined, boom = 0
  const errs: string[] = []
  const orig = log.error
  log.error = ((_c: string, m: string) => { errs.push(m) }) as typeof log.error
  const stop = startJobs(ctx, [plug([
    { id: 'tick', every: 10, run: async () => { runs++ } },
    { id: 'hang', every: 10, run: (_c, s) => { signal = s; return new Promise<void>((_, rej) => s.addEventListener('abort', () => rej(new Error('aborted')))) } },
    { id: 'boom', every: 10, run: async () => { boom++; throw new Error('kaput') } },
  ])])
  try {
    await waitFor(() => runs > 0 && boom > 1 && !!signal)
    assert.ok(errs.some((e) => /job boom failed: kaput/.test(e))) // logged, and the runner kept going (boom ran again)
    assert.equal(errs.some((e) => /job hang/.test(e)), false) // an abort is not an error
    assert.equal(abortJobs(ctx), 1) // the in-flight hang run
    assert.equal(signal!.aborted, true)
    ctx.settings.setHalted(true)
    await new Promise((r) => setTimeout(r, 40)) // let in-flight ticks drain
    const before = runs
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(runs, before) // halted: no new runs
  } finally { stop(); log.error = orig; cleanup() }
})

test('jobs: Stop all through loop.interruptAll aborts in-flight jobs and counts them', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let signal: AbortSignal | undefined
  const stop = startJobs(ctx, [plug([{ id: 'hang', every: 10, run: (_c, s) => { signal = s; return new Promise<void>(() => {}) } }])])
  try {
    await waitFor(() => !!signal)
    assert.ok(ctx.loop.interruptAll() >= 1)
    assert.equal(signal!.aborted, true)
  } finally { stop(); cleanup() }
})

test('jobs: a plugin the owner switched off runs nothing, and runs again when switched back on', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let runs = 0
  const stop = startJobs(ctx, [plug([{ id: 'tick', every: 10, run: async () => { runs++ } }])])
  try {
    ctx.settings.put({ disabledPlugins: ['jobp'] }, 'owner')
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(runs, 0, 'off: no run')
    ctx.settings.put({ disabledPlugins: [] }, 'owner')
    await waitFor(() => runs > 0)
  } finally { stop(); cleanup() }
})
