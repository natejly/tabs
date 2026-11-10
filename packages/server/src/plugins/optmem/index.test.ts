import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextReport, layout, type Seg } from '../../context.js'
import { mem } from './optmem.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'

const est = (s: string) => Math.ceil(s.length / 4)
const wakeText = (system: { text: string }[]) => system.map((b) => b.text).filter((t) => t.startsWith('Your memory') || t.startsWith('What you know about the owner')).join('\n')

test('a rewritten wake drops cachedPct; the session pin keeps the history prefix until the memory changes', async () => {
  const claude = new FakeClaude([[text('one')], [text('two')], [text('two b')], [text('three')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    mem(ctx).append(main.id, 'Owner likes tea')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hello' })
    await ctx.loop.idle(main.id)
    mem(ctx).append(main.id, 'Owner is a vegetarian')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'again' })
    await ctx.loop.idle(main.id)
    const [a, b] = [claude.calls[0]!, claude.calls[1]!]
    assert.match(wakeText(a.system), /tea/)
    assert.doesNotMatch(wakeText(a.system), /vegetarian/)
    assert.match(wakeText(b.system), /vegetarian/) // the log moved, so the pinned wake was rebuilt
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2b', text: 'once more' })
    await ctx.loop.idle(main.id)
    assert.equal(JSON.stringify(claude.calls[2]!.system), JSON.stringify(b.system)) // unchanged memory: the pin holds

    let persona = 0
    for (const block of a.system) { persona += est(block.text); if (block.cache_control) break }
    const tools = est(JSON.stringify(a.tools))
    const wake = est(wakeText(a.system))
    const history = 200_000
    const segs: Seg[] = [
      { id: 'tools:hot', label: 'Tools', group: 'tools', kind: 'tools', tokens: tools },
      { id: 'system', label: 'System persona', group: 'system', kind: 'system', tokens: persona },
      { id: 'ctx:memory:0', label: 'Memory', group: 'memory', kind: 'memory', tokens: wake },
      { id: 'history', label: 'Conversation', group: 'conversation', kind: 'chat', tokens: history },
    ]
    const used = segs.reduce((n, s) => n + s.tokens, 0)
    const pct = (cacheRead: number) => Math.round((cacheRead / used) * 100) // context.ts cachedPct
    const hitRead = tools + persona + wake + history // history breakpoint holds when the wake is unchanged
    const missRead = tools + persona // wake rewrite: only the persona breakpoint still hits
    const hit = layout(segs, hitRead, used)
    const miss = layout(segs, missRead, used)
    assert.ok(pct(hitRead) - pct(missRead) >= 30, `frozen ${pct(hitRead)}% vs rewritten ${pct(missRead)}%`)
    assert.equal(hit.sources.find((s) => s.group === 'memory')!.cachedTokens, wake)
    assert.equal(miss.sources.find((s) => s.group === 'memory')!.cachedTokens, 0)
    assert.equal(miss.sources.find((s) => s.id === 'history')!.cachedTokens, 0)

    const agent = ctx.agents.get(main.id)!
    const memTokens = (id: string) => contextReport(ctx, agent, id === 'preview' ? {} : undefined).then((r) => (r.sources ?? []).filter((s) => s.group === 'memory').reduce((n, s) => n + s.tokens, 0))
    assert.ok(await memTokens('preview') >= await memTokens('held'), 'settings preview reads the live wake')
    const off = await ctx.slots.get('memory', { agent }).wake(main.id, () => true, { agent: { ...agent, context: { ownWakeLines: 0, sharedWakeLines: 0 } } })
    assert.deepEqual([off ?? []].flat().filter(Boolean), [])

    ctx.agents.fresh(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm3', text: 'next chat' })
    await ctx.loop.idle(main.id)
    assert.match(wakeText(claude.calls[3]!.system), /vegetarian/)
  } finally { cleanup() }
})

test('shared-summary edits are refused once the chat has read untrusted content, even on a clean-looking turn', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const t = ctx.plugins.get('optmem')!.tools.find((x) => x.name === 'memory_nap')!
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), chat: new Set(['web']), source: 'user' }
    assert.match(await t.run({ range: '0-1', text: 'x', scope: 'owner' }, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source: 'user', isChild: false } as never), /^Skipped/)
  } finally { cleanup() }
})
