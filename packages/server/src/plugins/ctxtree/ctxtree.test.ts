import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Msg } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { cachePrefix } from '../../snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { EMERGENCY_AT, NUDGE_AT, compress, enabled, expand, fold, openTokens, refOf, search } from './tree.js'

const sidOf = (ctx: Ctx) => ctx.agents.ensureMain().currentSessionId
const on = (ctx: Ctx) => ctx.settings.put({ loop: { ctxtree: true } }, 'owner')
const say = (ctx: Ctx, sid: string, s: string) => ctx.msgs.append(sid, { role: 'user', content: s })
const reply = (ctx: Ctx, sid: string, s = 'ok') => ctx.msgs.append(sid, { role: 'assistant', content: [{ type: 'text', text: s }] })
const tok = (m: Msg) => Math.ceil(JSON.stringify(m).length / 4)
const flat = (msgs: Msg[]) => msgs.map((m) => (typeof m.content === 'string' ? m.content : (m.content as { text?: string }[]).map((b) => b.text ?? '').join('\n'))).join('\n')
/** Share of `next` that is a byte-identical prefix of `prev` (what a cache read would hit). */
function cachePct(prev: Msg[], next: Msg[]): number {
  let i = 0, hit = 0
  while (i < prev.length && i < next.length && JSON.stringify(prev[i]) === JSON.stringify(next[i])) hit += tok(next[i++]!)
  const all = next.reduce((n, m) => n + tok(m), 0)
  return all ? Math.round((100 * hit) / all) : 100
}
const headOf = (view: Msg[]) => { let n = 0; for (const m of view) { if (!JSON.stringify(m).includes('<ctx ')) break; n++ } return n }

test('fold tags the model view, keeps raw messages, and drops the nudge after compress', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    on(ctx)
    const sid = sidOf(ctx)
    const fat = 'x'.repeat(NUDGE_AT * 4)
    say(ctx, sid, fat)
    reply(ctx, sid)
    say(ctx, sid, 'live question')
    const before = fold(ctx, sid, ctx.msgs.load(sid))
    assert.match(flat(before), /<m id="m00000"\/>/)
    assert.match(flat(before), /ctx_compress \{ranges: \["m00000-m00001"\]/)
    assert.equal(JSON.stringify(ctx.msgs.load(sid)).includes('<m id='), false)
    const saved = compress(ctx, sid, ['m00000-m00001'], 'We chose the north road')
    assert.match(saved, /b1 saved \(tier 1, m00000-m00001\)/)
    assert.doesNotMatch(saved, /ctx_compress/)
    const after = fold(ctx, sid, ctx.msgs.load(sid))
    assert.match(flat(after.slice(0, 1)), /<ctx id="b1"/)
    assert.match(flat(after), /live question/)
    assert.doesNotMatch(flat(after), /ctx_compress/)
    assert.match(JSON.stringify(ctx.msgs.load(sid)), /north road|x{20}/)
    assert.equal(ctx.msgs.load(sid).length, 3)
    assert.match(search(ctx, sid, 'north'), /b1/)
    assert.match(search(ctx, sid, 'xxxxx'), /m00000/)
    assert.match(expand(ctx, sid, 'b1'), /opened/)
    const opened = fold(ctx, sid, ctx.msgs.load(sid))
    assert.match(flat(opened), /<m id="m00000"\/>/)
    assert.doesNotMatch(flat(opened.slice(0, 1)), /<ctx id="b1"/)
  } finally { cleanup() }
})

test('a tier-2 block suggests memory_note and expand restores the children', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    on(ctx)
    const sid = sidOf(ctx)
    say(ctx, sid, 'alpha')
    reply(ctx, sid, 'one')
    say(ctx, sid, 'live')
    compress(ctx, sid, ['m00000-m00001'], 'CHILD-ONE')
    reply(ctx, sid, 'ack')
    say(ctx, sid, 'beta')
    reply(ctx, sid)
    say(ctx, sid, 'live2')
    compress(ctx, sid, [`${refOf(2)}-${refOf(5)}`], 'CHILD-TWO')
    const folded = compress(ctx, sid, ['b1-b2'], 'PARENT')
    assert.match(folded, /tier 2/)
    assert.match(folded, /memory_note/)
    assert.throws(() => expand(ctx, sid, 'b1'), /inside b3/)
    const view = flat(fold(ctx, sid, ctx.msgs.load(sid)))
    assert.match(view, /PARENT/)
    assert.doesNotMatch(view, /CHILD-ONE/)
    assert.match(expand(ctx, sid, 'b3'), /b1, b2/)
    assert.match(flat(fold(ctx, sid, ctx.msgs.load(sid))), /CHILD-ONE/)
  } finally { cleanup() }
})

test('server compaction stays off until the uncovered tail is an emergency', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sid = sidOf(ctx)
    const plugin = ctx.plugins.get('ctxtree')!
    const agent = ctx.agents.ensureMain()
    assert.equal(plugin.serverCompaction!(ctx, agent, sid, { setting: true, messages: [] }), undefined)
    on(ctx)
    say(ctx, sid, 'short')
    assert.equal(plugin.serverCompaction!(ctx, agent, sid, { setting: true, messages: [] }), false)
    say(ctx, sid, 'y'.repeat(EMERGENCY_AT * 4))
    assert.ok(openTokens(ctx, sid) >= EMERGENCY_AT)
    assert.equal(plugin.serverCompaction!(ctx, agent, sid, { setting: true, messages: [] }), true)
    assert.equal(plugin.serverCompaction!(ctx, agent, sid, { setting: false, messages: [] }), false)
    assert.equal(plugin.viewMessages!(ctx, agent, sid, ctx.msgs.load(sid))?.length, fold(ctx, sid, ctx.msgs.load(sid)).length)
  } finally { cleanup() }
})

test('a turn folds at the head and leaves the cached system and tools alone', async () => {
  const claude = new FakeClaude([
    [toolUse('c1', 'ctx_compress', { ranges: ['m00000-m00001'], summary: 'Trip goes north' })],
    [text('folded')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    on(ctx)
    const main = ctx.agents.ensureMain()
    const sid = main.currentSessionId
    say(ctx, sid, 'plan the trip')
    reply(ctx, sid, 'we go north')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'and then?' })
    await ctx.loop.idle(main.id)
    const [a, b] = [claude.calls[0]!, claude.calls[1]!]
    assert.equal(a.compaction, false)
    assert.equal(b.compaction, false)
    assert.equal(cachePrefix(a.system, a.tools), cachePrefix(b.system, b.tools))
    assert.match(flat(a.messages), /<m id="m00000"\/>/)
    assert.doesNotMatch(flat([b.messages[0]!]), /Trip goes north/) // L2: the user turn is only the server's marker
    assert.equal(b.messages[1]!.role, 'assistant')
    assert.match(flat([b.messages[1]!]), /Trip goes north/)
    assert.doesNotMatch(flat(b.messages), /plan the trip/)
    assert.match(JSON.stringify(ctx.msgs.load(sid)), /plan the trip/)
    assert.equal(JSON.stringify(ctx.msgs.load(sid)).includes('<m id='), false)
  } finally { cleanup() }
})

test('with the tree off, server compaction stays on the setting', async () => {
  const claude = new FakeClaude([[text('hi')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hi' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls[0]!.compaction, true)
    assert.equal(flat(claude.calls[0]!.messages).includes('<m id='), false)
  } finally { cleanup() }
})

test('soak: a long session keeps an append-only summary prefix and a high cache-read share', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    on(ctx)
    const sid = sidOf(ctx)
    const fat = 'x'.repeat(NUDGE_AT * 4)
    const pcts: number[] = []
    let prev: Msg[] | undefined
    for (let round = 0; round < 6; round++) {
      if (round > 0) reply(ctx, sid, `ack ${round}`)
      say(ctx, sid, `${fat} round ${round}`)
      reply(ctx, sid)
      say(ctx, sid, `live ${round}`)
      const n = flat(fold(ctx, sid, ctx.msgs.load(sid)))
      const range = /ranges: \["(m\d+-m\d+)"\]/.exec(n)?.[1]
      assert.ok(range, `round ${round} should ask for a fold`)
      compress(ctx, sid, [range!], `summary ${round} of the north road`)
      const view = fold(ctx, sid, ctx.msgs.load(sid))
      if (prev) {
        const h = headOf(prev)
        assert.equal(JSON.stringify(view.slice(0, h)), JSON.stringify(prev.slice(0, h)), `round ${round} rewrote the summary prefix`)
        pcts.push(cachePct(prev, view))
      }
      prev = view
      assert.equal(ctx.msgs.load(sid).some((m) => JSON.stringify(m).includes(`${fat} round ${round}`)), true)
    }
    const quietBefore = prev!
    say(ctx, sid, 'one more')
    const quiet = fold(ctx, sid, ctx.msgs.load(sid))
    const quietPct = cachePct(quietBefore, quiet)
    const last = pcts[pcts.length - 1]!
    assert.ok(last >= 70, `fold turns cache-read ${pcts.join('%, ')}%`)
    assert.ok(quietPct >= 80, `quiet turn cache-read ${quietPct}% (folds were ${pcts.join('%, ')}%)`)
    assert.equal(ctx.msgs.load(sid).length, 6 * 3 + 5 + 1) // 6 folds of user/reply/live, plus 5 acks between, plus the quiet line
  } finally { cleanup() }
})

test('unset ctxtree defaults on for every model (none has server-side context editing since the API-key route was cut); an explicit setting wins', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sid = sidOf(ctx)
    const agent = ctx.agents.ensureMain()
    const plugin = ctx.plugins.get('ctxtree')!
    const view = () => plugin.viewMessages!(ctx, agent, sid, ctx.msgs.load(sid))
    say(ctx, sid, 'hello')
    const model = (m: string) => ctx.settings.put({ model: m } as never, 'owner')
    ctx.settings.put({ loop: { ctxtree: undefined } } as never, 'owner')
    model('claude-cli:claude-sonnet-5-5')
    assert.equal(enabled(ctx, agent), true)
    assert.match(flat(view()!), /<m id="m00000"\/>/)
    model('openai:gpt-5')
    assert.equal(enabled(ctx, agent), true)
    assert.match(flat(view()!), /<m id="m00000"\/>/)
    ctx.settings.put({ loop: { ctxtree: false } }, 'owner')
    assert.equal(enabled(ctx, agent), false)
    model('claude-cli:claude-sonnet-5-5')
    ctx.settings.put({ loop: { ctxtree: true } }, 'owner')
    assert.equal(enabled(ctx, agent), true)
  } finally { cleanup() }
})

test('default-on fold keeps tool_use/tool_result paired and leaves the stored transcript alone', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sid = sidOf(ctx)
    ctx.settings.put({ model: 'openai:gpt-5' } as never, 'owner')
    say(ctx, sid, 'go')
    ctx.msgs.append(sid, { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'x', input: {} }] } as Msg)
    ctx.msgs.append(sid, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'z'.repeat(NUDGE_AT * 4) }] } as Msg)
    reply(ctx, sid)
    say(ctx, sid, 'next')
    const stored = JSON.stringify(ctx.msgs.load(sid))
    compress(ctx, sid, ['m00000-m00003'], 'ran x')
    const view = fold(ctx, sid, ctx.msgs.load(sid))
    const ids = (role: string, type: string) => view.filter((m) => m.role === role).flatMap((m) => (m.content as { type: string; id?: string; tool_use_id?: string }[]).filter((b) => b.type === type).map((b) => b.id ?? b.tool_use_id))
    assert.deepEqual(ids('assistant', 'tool_use'), ids('user', 'tool_result'))
    assert.equal(JSON.stringify(ctx.msgs.load(sid)), stored)
  } finally { cleanup() }
})
