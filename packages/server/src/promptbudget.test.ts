import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderId } from '@grokbot/protocol'
import { ENTRY_BYTES, mem, OWNER } from './plugins/optmem/optmem.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** system + tools + memory of a Bot with every plugin on and a full-size memory must stay under this (chars/4). */
const BUDGET = 15_000
const est = (s: string) => Math.ceil(s.length / 4)

for (const provider of ['anthropic', 'openai'] as ProviderId[])
  test(`prompt budget: all plugins + full memory stays under ${BUDGET} tokens (${provider})`, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const id = ctx.agents.ensureMain().id
      const agent = ctx.agents.update(id, { plugins: ctx.plugins.list().map((p) => p.id) })
      // Worst case memory: every line at the size cap, past the wake limits, so the wake shows its full line count.
      const line = (i: number) => `${i} `.padEnd(ENTRY_BYTES - 3, 'x')
      for (let i = 0; i < 200; i++) mem(ctx).append(id, line(i), undefined, 0)
      for (let i = 0; i < 60; i++) mem(ctx).append(OWNER, line(i), 'owner', 0, id)
      const snap = buildSnapshot(ctx, agent, { provider })
      const sys = await buildSystem(ctx, agent, snap)
      const parts = [
        ...sys.map((b, i) => ({ label: i === 0 ? 'product prompt' : i === 1 ? 'persona + plugin guides' : `context block ${i - 1} (memory, files)`, tokens: est(b.text) })),
        ...snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading).map((p) => ({ label: `tool ${(p as { name?: string }).name}`, tokens: est(JSON.stringify(p)) })),
      ]
      const total = parts.reduce((n, p) => n + p.tokens, 0)
      const top = [...parts].sort((a, b) => b.tokens - a.tokens).slice(0, 8).map((p) => `  ${String(p.tokens).padStart(6)}  ${p.label}`).join('\n')
      assert.ok(total < BUDGET, `Prompt is ${total} tokens (chars/4), over the ${BUDGET} budget. Biggest parts:\n${top}\nTrim the largest first (tool descriptions, plugin guides, memory wake lines).`)
    } finally { cleanup() }
  })
