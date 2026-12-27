import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderId } from '@boathouse/protocol'
import { uiComponentsDoc } from '@boathouse/protocol'
import { resetSandboxProbe } from './plugins/botcomputer/procs.js'
import genui from './plugins/genui/index.js'
import { ENTRY_BYTES, mem, OWNER } from './plugins/optmem/optmem.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** system + tools + memory of a Bot with every plugin on and a full-size memory must stay under this (chars/4). */
const BUDGET = 16_965 // optional `model` on task and run_in_background: was 16_940; +25 measured (anthropic 16,958). Before that: merged tree measured anthropic 16,933, openai 16,745 (rounded up to the next 10; includes the box edit/job sentence in the prompt and the ask_owner cases). Branches: was 16_210; +340 measured (anthropic 16,546, openai about 16,346) for the owner-requested rules: unattended runs, verification, provenance, opening sentence (prompt.ts). Plus the tooling branch: was 16_420; +125 measured for the guard sentences on todo_write, chrome, ask_owner and memory_note (hot). Was 16_390; +37 measured for from/to on box_read_file (hot). Was 16_210; +176 measured for box_edit_file (hot, next to box_write_file). Was 15_897; +307 measured for the python plugin (hot python_run tool + guide, on by default, #678). Was 15_200; +697 measured for five hot tools (host_shell, chrome, browse, gmail_read, drive_search) that skip the tool_search hop. Was 15_000; +100 for memory_nap, which is in the list while a compression is due (the worst case below is one); +100 for the voice not-connected note (voice has no key or whisper here)
const est = (s: string) => Math.ceil(s.length / 4)
/** A usual home folder in place of the test's temp folder, whose length depends on the computer. */
const usualHome = (s: string) => s.replace(/<computer home="[^"]*"/, `<computer home="/Users/owner/.boathouse/bots/${'0'.repeat(36)}/home"`)

for (const provider of ['claude-cli', 'openai'] as ProviderId[])
  test(`prompt budget: all plugins + full memory stays under ${BUDGET} tokens (${provider})`, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    resetSandboxProbe(false) // every Mac, and Linux without bubblewrap: the longer <computer> text. A run on Linux missed it.
    try {
      ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner') // the product default: makeCtx turns search off so scripted calls see every tool, which is not what a Bot is sent
      const id = ctx.agents.ensureMain().id
      const agent = ctx.agents.update(id, { plugins: ctx.plugins.list().map((p) => p.id) })
      // Worst case memory: every line at the size cap, past the wake limits, so the wake shows its full line count.
      const line = (i: number) => `${i} `.padEnd(ENTRY_BYTES - 3, 'x')
      for (let i = 0; i < 200; i++) mem(ctx).append(id, line(i), undefined, 0)
      for (let i = 0; i < 60; i++) mem(ctx).append(OWNER, line(i), 'owner', 0, id)
      const snap = buildSnapshot(ctx, agent, { provider })
      const sys = await buildSystem(ctx, agent, snap)
      const parts = [
        ...sys.map((b, i) => ({ label: i === 0 ? 'product prompt' : i === 1 ? 'persona + plugin guides' : `context block ${i - 1} (memory, files)`, tokens: est(usualHome(b.text)) })),
        ...snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading).map((p) => ({ label: `tool ${(p as { name?: string }).name}`, tokens: est(JSON.stringify(p)) })),
      ]
      const total = parts.reduce((n, p) => n + p.tokens, 0)
      const top = [...parts].sort((a, b) => b.tokens - a.tokens).slice(0, 8).map((p) => `  ${String(p.tokens).padStart(6)}  ${p.label}`).join('\n')
      assert.ok(total < BUDGET, `Prompt is ${total} tokens (chars/4), over the ${BUDGET} budget. Biggest parts:\n${top}\nTrim the largest first (tool descriptions, plugin guides, memory wake lines).`)
    } finally { resetSandboxProbe(); cleanup() }
  })

test('prompt budget: genui hot cost (guide + hot tools) <= 250 tokens, lazy component doc < 2500', () => {
  const hot = genui.tools.filter((t) => genui.hot.includes(t.name)).map((t) => JSON.stringify({ name: t.name, description: t.description, properties: t.properties }))
  const cost = est(genui.guide ?? '') + hot.reduce((n, h) => n + est(h), 0)
  assert.ok(cost <= 250, `genui hot cost is ${cost} tokens`)
  const doc = est(uiComponentsDoc())
  assert.ok(doc < 2500, `ui_components doc is ${doc} tokens`)
})
