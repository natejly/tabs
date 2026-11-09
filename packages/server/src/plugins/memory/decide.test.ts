import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ReviewRequest } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import type { MemoryStore } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { mem, OWNER } from '../optmem/optmem.js'
import { applyDecision, decide, decideMemory, setDecider, type MemoryDecision } from './decide.js'

const note = (ctx: Ctx, a: string, input: Record<string, unknown>) => {
  const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
  return ctx.plugins.get('memory')!.tools.find((t) => t.name === 'memory_note')!.run(input, { ctx, t: { agent: ctx.agents.get(a)! }, turn, source: 'user', isChild: false } as never)
}
const idOf = (user: string, text: string) => new RegExp(`^- (\\S+): ${text}$`, 'm').exec(user)?.[1]

test('decideMemory: no neighbours is ADD and does not call the model', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const d = await decideMemory(ctx, { agent, text: 'brand new fact', scope: 'bot' })
    assert.deepEqual(d, { op: 'ADD', text: 'brand new fact' } satisfies MemoryDecision)
    assert.equal(claude.reviews.length, 0)
  } finally { cleanup() }
})

test('memory_note: SUPERSEDE retires the contradicted line; UPDATE stores the merge; NOOP writes nothing', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => {
    const berlin = idOf(r.user, 'lives in Berlin')
    const tea = idOf(r.user, 'likes tea')
    if (berlin) return { op: 'SUPERSEDE', id: berlin, text: '' }
    if (tea && r.user.startsWith('New memory:\nlikes tea,')) return { op: 'UPDATE', id: tea, text: 'likes tea, no sugar' }
    if (tea) return { op: 'NOOP', id: tea, text: '' }
    return { op: 'ADD', id: '', text: '' }
  })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    assert.equal(await note(ctx, a, { text: 'lives in Berlin' }), 'Saved as #0.')
    assert.equal(claude.reviews.length, 0)
    const sup = await note(ctx, a, { text: 'lives in Lisbon' })
    assert.match(sup, /^Saved as #1\. Supersedes #0\./)
    assert.equal(claude.reviews.length, 1)
    assert.equal(claude.reviews[0]!.source, 'memory')
    assert.doesNotMatch(mem(ctx).wake(a, false), /Berlin/)
    assert.match(mem(ctx).wake(a, false), /Lisbon/)
    assert.equal(mem(ctx).recall(a, 'Berlin'), 'No match.')
    assert.deepEqual(mem(ctx).list(a).map((l) => l.text), ['lives in Lisbon'])

    const tea = await note(ctx, a, { text: 'likes tea' })
    assert.match(tea, /^Saved as #2\./)
    assert.doesNotMatch(tea, /Supersedes/)
    assert.match(await note(ctx, a, { text: 'likes tea' }), new RegExp(`^Already remembered as ${a}:2\\.$`))
    assert.equal(mem(ctx).len(a), 3)

    assert.match(await note(ctx, a, { text: 'likes tea, extra' }), /Supersedes #2/)
    assert.deepEqual(mem(ctx).list(a).map((l) => l.text), ['lives in Lisbon', 'likes tea, no sugar'])
  } finally { cleanup() }
})

test('memory_note: a bad id or a model failure still stores the line', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => {
    if (r.user.includes('Paris')) throw new Error('down')
    return { op: 'SUPERSEDE', id: 'nope', text: '' }
  })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    await note(ctx, a, { text: 'lives in Berlin' })
    const madrid = await note(ctx, a, { text: 'lives in Madrid' })
    assert.match(madrid, /^Saved as #1\./)
    assert.doesNotMatch(madrid, /Supersedes/)
    assert.match(mem(ctx).wake(a, false), /Berlin/)
    const paris = await note(ctx, a, { text: 'lives in Paris' })
    assert.match(paris, /^Saved as #2\./)
    assert.doesNotMatch(paris, /Supersedes/)
    assert.match(mem(ctx).wake(a, false), /Paris/)
    assert.equal(mem(ctx).list(a).length, 3)
  } finally { cleanup() }
})

test('memory_note: owner scope supersedes the shared line, not the Bot log', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => {
    const id = idOf(r.user, 'lives in Berlin')
    return { op: 'SUPERSEDE', id: id ?? '', text: '' }
  })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    await note(ctx, a, { text: 'lives in Berlin', scope: 'owner' })
    assert.match(await note(ctx, a, { text: 'lives in Lisbon', scope: 'owner' }), /Supersedes #0/)
    assert.deepEqual(mem(ctx).list(OWNER).map((l) => l.text), ['lives in Lisbon'])
    assert.equal(mem(ctx).len(a), 0)
    const old = ctx.db.prepare('SELECT superseded_by FROM mem_log WHERE agent_id=? AND idx=0').get(OWNER) as { superseded_by: number }
    assert.equal(old.superseded_by, 1)
  } finally { cleanup() }
})

describe('decide', { concurrency: 1 }, () => {

test('stub adds a new fact and noops an identical line', async () => {
  assert.deepEqual(await decide([], 'Sister is Ada'), { action: 'ADD', text: 'Sister is Ada' })
  assert.deepEqual(
    await decide([{ id: 'owner:0', text: 'Sister is Ada', scope: 'owner' }], 'sister   is ada'),
    { action: 'NOOP', text: 'sister   is ada', id: 'owner:0' },
  )
  assert.equal((await decide([{ id: 'owner:0', text: 'Lives in Austin', scope: 'owner' }], 'Lives in Brooklyn')).action, 'ADD')
})

test('setDecider replaces the stub', async () => {
  setDecider(() => ({ action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0' }))
  try {
    assert.deepEqual(await decide([{ id: 'owner:0', text: 'Lives in Austin', scope: 'owner' }], 'Lives in Brooklyn'), {
      action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0',
    })
  } finally {
    setDecider(undefined)
  }
})

function fakeStore() {
  const notes: { text: string; scope?: string; source?: string }[] = []
  const edits: { id: string; text: string }[] = []
  const removed: string[] = []
  const store = {
    async note(_agentId: string, text: string, o?: { scope?: string; source?: string }) {
      notes.push({ text, scope: o?.scope, source: o?.source })
      return 'saved'
    },
    async edit(id: string, text: string) {
      edits.push({ id, text })
      return true
    },
    async remove(id: string) {
      removed.push(id)
      return true
    },
  }
  return { notes, edits, removed, store: store as unknown as MemoryStore }
}

test('apply writes ADD, edits UPDATE, appends SUPERSEDE, skips NOOP', async () => {
  const m = fakeStore()
  const noted = () => m.notes.map((n) => `${n.scope}:${n.source}:${n.text}`)
  assert.equal(await applyDecision(m.store, 'bot', { action: 'NOOP', text: 'x' }), false)
  assert.deepEqual(noted(), [])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'ADD', text: 'Sister is Ada' }), true)
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada'])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'UPDATE', text: 'Sister is Ada Lovelace', id: 'owner:0' }), true)
  assert.deepEqual(m.edits.map((e) => `${e.id}:${e.text}`), ['owner:0:Sister is Ada Lovelace'])
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada'])
  assert.equal(await applyDecision(m.store, 'bot', { action: 'SUPERSEDE', text: 'Lives in Brooklyn', id: 'owner:0' }), true)
  assert.deepEqual(noted(), ['owner:owner:Sister is Ada', 'owner:owner:Lives in Brooklyn'])
  assert.deepEqual(m.removed.map((id) => id), [])
})

})

test('memory_note: over-length text is rejected before the decide model is called', async () => {
  const claude = new FakeClaude([], () => ({ op: 'ADD', id: '', text: '' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    await note(ctx, a, { text: 'a neighbour' })
    await assert.rejects(note(ctx, a, { text: 'a neighbour '.repeat(40) }), /Too long/)
    assert.equal(claude.reviews.length, 0)
  } finally { cleanup() }
})
