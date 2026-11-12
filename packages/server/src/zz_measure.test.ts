import { test } from 'node:test'
import type { ProviderId } from '@boathouse/protocol'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'
const est = (s: string) => Math.ceil(s.length / 4)
test('measure', async () => {
  const out: string[] = []
  for (const provider of ['anthropic', 'openai'] as ProviderId[]) for (const mode of ['all', 'default', 'narrow']) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      const id = ctx.agents.ensureMain().id
      const plugins = mode === 'all' ? ctx.plugins.list().map((p) => p.id) : mode === 'default' ? ctx.plugins.defaultIds() : ['core']
      const agent = ctx.agents.update(id, { plugins })
      const snap = buildSnapshot(ctx, agent, { provider })
      const sys = await buildSystem(ctx, agent, snap)
      const s = sys.reduce((n, b) => n + est(b.text), 0)
      const t = snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading).reduce((n, p) => n + est(JSON.stringify(p)), 0)
      out.push(`${provider} ${mode}: system ${s} tools ${t} total ${s + t}`)
    } finally { cleanup() }
  }
  console.log('MEASURE\n' + out.join('\n'))
})
