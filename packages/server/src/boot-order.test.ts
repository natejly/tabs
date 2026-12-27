// The start of a server that sets none of the settings for an unattended one: what runs, in which order, and what waits for what.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { Coll, kvSet } from './db.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, text, waitFor } from './testutil.js'

test('with no settings: every migration, then plugin starts, then waiting turns, then booted hooks, then the scheduler and what was due', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-order-'))
  process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }))
  const seen: string[] = []
  const probe = (id: string, more: Partial<PluginManifest> = {}): PluginManifest => ({
    id, name: id, icon: 'x', version: '1.0.0', description: id, tools: [], hot: [], outbound: [], hidden: true, suggestable: false, halt: () => 0,
    migrate: async () => { seen.push(`${id} migrate`); await new Promise((r) => setTimeout(r, 30)); seen.push(`${id} migrated`) },
    start: () => { seen.push(`${id} start`) }, booted: () => { seen.push(`${id} booted`) }, ...more,
  } as PluginManifest)
  const claude = new FakeClaude([[text('one')], [text('two')], [text('three')]])
  const stream = claude.stream.bind(claude)
  claude.stream = async (req, h) => { seen.push(`turn ${/OWNER WAITS/.test(JSON.stringify(req.messages)) ? 'queued message' : 'routine'}`); return stream(req, h) }
  const plugins = [probe('aa'), probe('bb', { migrate: () => { seen.push('bb migrate'); throw new Error('bb broke') } })]
  const mk = (): Ctx => createCtx({ claude, cfg: loadConfig({}, root), plugins, slotDefaults: { retrieval: 'keyword' } as never })
  const close = (c: Ctx) => { c.tasks.stop(); void c.plugins.stop(); c.scheduler.stop(); c.db.close() }

  const first = mk()
  const main = first.agents.ensureMain().id
  first.agents.update(main, { autoMode: false })
  const id = first.scheduler.create(main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' }).id
  new Coll<never>(first.db, 'routines').put({ ...first.scheduler.get(id), nextRunAt: Date.now() - 3600_000 } as never)
  first.tx.add(main, first.agents.get(main)!.currentSessionId, { kind: 'user_message', text: 'OWNER WAITS', initiator: 'user' } as never, undefined, 'q1')
  kvSet(first.db, `queue:${main}`, JSON.stringify([{ messageId: 'q1', text: 'OWNER WAITS', initiator: 'user', at: Date.now() }]))
  close(first)

  const ctx = mk()
  try {
    const spy = <T extends object, K extends keyof T & string>(o: T, k: K, name: string) => { const was = o[k] as (...a: unknown[]) => unknown; o[k] = ((...a: unknown[]) => { seen.push(name); return was.apply(o, a) }) as never }
    spy(ctx.loop, 'resume', 'restore queues')
    spy(ctx.tasks, 'recover', 'jobs')
    spy(ctx.inbox, 'reconcile', 'inbox')
    spy(ctx.scheduler, 'start', 'scheduler')
    await recover(ctx)
    const atReturn = seen.length
    await waitFor(() => claude.calls.length >= 2)
    await ctx.loop.idle(main)
    assert.deepEqual(seen.slice(0, atReturn).filter((s) => !s.startsWith('turn')), [
      'restore queues', 'jobs', 'aa migrate', 'aa migrated', 'bb migrate', 'aa start', 'bb start', 'inbox', 'aa booted', 'bb booted', 'scheduler',
    ])
    assert.ok(seen.indexOf('turn queued message') > seen.indexOf('bb start'), 'a restored message waits for the plugins')
    assert.ok(seen.indexOf('turn routine') > seen.indexOf('scheduler'))
    assert.equal(ctx.agents.get(main)!.status, 'idle')
  } finally { close(ctx) }
})
