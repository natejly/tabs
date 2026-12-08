import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Ctx } from './ctx.js'
import { abortJobs, startJobs } from './plugins/jobs.js'
import { diskFiles } from './plugins/files/disk.js'
import { scopeCtx } from './plugins/scope.js'
import type { PluginManifest } from './plugins/types.js'
import { CtxWeakMap, CtxWeakSet, rawCtx } from './rawctx.js'
import { getRetrieval, setRetrieval, type Retrieval } from './plugins/retrieval/filesearch.js'
import { FakeClaude, makeCtx } from './testutil.js'

const scoped = (ctx: Ctx, warn?: (p: string, k: string) => void) => scopeCtx(ctx, { id: 'x' } as PluginManifest, warn)

test('rawCtx maps a scoped ctx to the real one, identity otherwise', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scoped(ctx)
    assert.notEqual(s, ctx)
    assert.equal(rawCtx(s), ctx)
    assert.equal(rawCtx(ctx), ctx)
  } finally { cleanup() }
})

test('CtxWeakMap / CtxWeakSet share state between raw and scoped ctx', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scoped(ctx)
    const m = new CtxWeakMap<number>()
    m.set(ctx, 1)
    assert.equal(m.get(s), 1)
    assert.ok(m.has(s))
    m.set(s, 2)
    assert.equal(m.get(ctx), 2)
    assert.ok(m.delete(s))
    assert.ok(!m.has(ctx))

    const w = new CtxWeakSet()
    w.add(s)
    assert.ok(w.has(ctx) && w.has(s))
    assert.ok(w.delete(ctx))
    assert.ok(!w.has(s))
  } finally { cleanup() }
})

test('converted modules share state across raw and scoped ctx', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const s = scoped(ctx)
    assert.equal(diskFiles(s), diskFiles(ctx), 'one FileStore per server')

    const r: Retrieval = { search: async () => [] }
    setRetrieval(s, r)
    assert.equal(getRetrieval(ctx), r)
    setRetrieval(ctx, undefined)
    assert.notEqual(getRetrieval(s), r)

    let started!: () => void
    const up = new Promise<void>((r) => (started = r))
    let sig: AbortSignal | undefined
    const job = { id: 'a', every: 10, run: (_c: Ctx, signal: AbortSignal) => { sig = signal; started(); return new Promise<void>((r) => signal.addEventListener('abort', () => r())) } }
    assert.equal(ctx.settings.get().halted, false)
    const stop = startJobs(ctx, [{ id: 'j', jobs: [job] } as unknown as PluginManifest])
    const keep = setInterval(() => {}, 1000) // jobs' timers are unref'd; keep the loop alive until started
    await up
    clearInterval(keep)
    assert.equal(abortJobs(s), 1, 'job started on the raw ctx is aborted through the proxy')
    assert.ok(sig?.aborted)
    stop()
  } finally { cleanup() }
})

test('scoped ctx stays warn-only: safety writes apply, approvals returns the real object', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const warns: string[] = []
    const s = scoped(ctx, (_p, k) => void warns.push(k))
    assert.doesNotThrow(() => s.settings.put({ trustedDomains: ['example.com'] }, 'owner'))
    assert.deepEqual(ctx.settings.get().trustedDomains, ['example.com'])
    const id = ctx.agents.ensureMain().id
    assert.doesNotThrow(() => s.agents.update(id, { skipPermissions: true }))
    assert.equal(ctx.agents.get(id)?.skipPermissions, true)
    assert.equal(s.approvals, ctx.approvals)
    assert.deepEqual(warns, ['settings.trustedDomains', 'agents.skipPermissions', 'approvals'])
  } finally { cleanup() }
})

// Guard: ctx-keyed state must use CtxWeakMap/CtxWeakSet or a proxied plugin ctx silently splits it.
test('no raw WeakMap<Ctx>/WeakSet<Ctx> in server source', () => {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const bad = (fs.readdirSync(root, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && path.basename(f) !== 'rawctx.ts')
    .filter((f) => /new\s+Weak(Map|Set)\s*<\s*Ctx\b/.test(fs.readFileSync(path.join(root, f), 'utf8')))
  assert.deepEqual(bad, [], 'use CtxWeakMap/CtxWeakSet from rawctx.ts')
})
