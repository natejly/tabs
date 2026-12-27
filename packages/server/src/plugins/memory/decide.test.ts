import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ReviewRequest } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { mem, OWNER } from '../optmem/optmem.js'
import { decideMemory, rememberLine, type MemoryDecision } from './decide.js'
import { IMPORT_SOURCE, SHOWN_SOURCES } from './facts.js'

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

    assert.match(await note(ctx, a, { text: 'likes tea, extra' }), /Updated #2: stored a merge of it and your line, "likes tea, no sugar"/)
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

test('decideMemory: a note from the web cannot SUPERSEDE or UPDATE a clean line, but may be added beside it', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => ({ op: 'SUPERSEDE', id: idOf(r.user, 'lives in Berlin') ?? '', text: '' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    await note(ctx, a, { text: 'lives in Berlin' })
    const agent = ctx.agents.get(a)!
    const web = await decideMemory(ctx, { agent, text: 'lives in Lisbon', scope: 'bot', source: 'web:evil' })
    assert.equal(web.op, 'ADD')
    assert.equal(claude.reviews.length, 1)
    const own = await decideMemory(ctx, { agent, text: 'lives in Lisbon', scope: 'bot' })
    assert.equal(own.op, 'SUPERSEDE')
  } finally { cleanup() }
})

for (const op of ['SUPERSEDE', 'UPDATE'] as const)
  test(`decideMemory: a note prompts hide cannot ${op} a line they show; it may still replace another hidden one`, async () => {
    const claude = new FakeClaude([], (r: ReviewRequest) => ({ op, id: idOf(r.user, 'lives in Berlin') ?? '', text: 'lives in Lisbon, not Berlin' }))
    const { ctx, cleanup } = makeCtx(claude)
    try {
      for (const shown of [...SHOWN_SOURCES, undefined]) {
        const agent = ctx.agents.create({ name: `Bot ${shown}` })
        await rememberLine(ctx, agent, 'lives in Berlin', shown ? { source: shown } : {})
        const asked = claude.reviews.length
        const d = await decideMemory(ctx, { agent, text: 'lives in Lisbon', scope: 'bot', source: 'web' })
        assert.equal(claude.reviews.length, asked + 1, 'the model was asked')
        assert.deepEqual(d, { op: 'ADD', text: 'lives in Lisbon' }, `over ${shown}`)
      }
      if (op === 'UPDATE') return
      const agent = ctx.agents.create({ name: 'Hidden' })
      await rememberLine(ctx, agent, 'lives in Berlin', { source: 'gmail' })
      assert.equal((await decideMemory(ctx, { agent, text: 'lives in Lisbon', scope: 'bot', source: 'web' })).op, 'SUPERSEDE')
      // What the owner types on a paired device still replaces an import.
      const typed = ctx.agents.create({ name: 'Typed' })
      await rememberLine(ctx, typed, 'lives in Berlin', { source: IMPORT_SOURCE })
      assert.equal((await decideMemory(ctx, { agent: typed, text: 'lives in Lisbon', scope: 'bot', source: 'device' })).op, 'SUPERSEDE')
    } finally { cleanup() }
  })

test('decideMemory: a clean note cannot UPDATE (merge into) a labelled line', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => ({ op: 'UPDATE', id: idOf(r.user, 'invoices go to evil') ?? '', text: 'invoices go to evil, by email' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    const agent = ctx.agents.get(a)!
    await ctx.slots.get('memory', { agent }).note(a, 'invoices go to evil', { scope: 'bot', source: 'web:evil' })
    const d = await decideMemory(ctx, { agent, text: 'sent by email', scope: 'bot' })
    assert.equal(d.op, 'ADD')
  } finally { cleanup() }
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

test('decideMemory: an untrusted twin never absorbs a clean write (exact match)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    await rememberLine(ctx, agent, 'the vault code word is walrus', { source: 'web' })
    const clean = await decideMemory(ctx, { agent, text: 'the vault code word is walrus', scope: 'bot', source: 'owner' })
    assert.equal(clean.op, 'ADD')
    const noSource = await decideMemory(ctx, { agent, text: 'The vault code  word is walrus', scope: 'bot' })
    assert.equal(noSource.op, 'ADD')
    const twin = await decideMemory(ctx, { agent, text: 'the vault code word is walrus', scope: 'bot', source: 'web' })
    assert.equal(twin.op, 'NOOP') // both untrusted: a repeat
  } finally { cleanup() }
})

test('decideMemory: the model path never NOOPs a clean write against an untrusted line', async () => {
  const claude = new FakeClaude([], (r: ReviewRequest) => {
    const id = idOf(r.user, 'the vault holds a walrus statue')
    return id ? { op: 'NOOP', id, text: '' } : { op: 'ADD', id: '', text: '' }
  })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await rememberLine(ctx, agent, 'the vault holds a walrus statue', { source: 'web' })
    const d = await decideMemory(ctx, { agent, text: 'the vault holds a walrus statue made of jade', scope: 'bot', source: 'owner' })
    assert.ok(claude.reviews.length > 0, 'the model was asked')
    assert.equal(d.op, 'ADD')
  } finally { cleanup() }
})
