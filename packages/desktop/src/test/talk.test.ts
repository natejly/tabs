import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSegmenter } from '../renderer/src/lib/talk/vad'
import { encodeWav } from '../renderer/src/lib/talk/wav'
import { chunkSentences, createSentenceChunker } from '../renderer/src/lib/talk/chunk'
import { createSpeechQueue } from '../renderer/src/lib/talk/queue'
import { createFillerGate, fillerFor } from '../renderer/src/lib/talk/filler'
import { formatElapsed, pillLabel } from '../renderer/src/lib/talk/pill'
import { createTalkState, talkReduce, type TalkEvent, type TalkState } from '../renderer/src/lib/talk/machine'
import { findCommand, matchCommands, type CommandEnv } from '../renderer/src/lib/commands'
import { createReplyAdapter } from '../renderer/src/lib/talk/replies'
import type { Entry, EntryBody } from '@boathouse/protocol'

const SR = 1000 // 1 sample = 1 ms keeps the arithmetic obvious
const frame = (ms: number, amp: number) => new Float32Array(ms).fill(amp)

function seg(opts: Record<string, number> = {}) {
  const got: { ms: number; pcm: Float32Array }[] = []
  const ev: string[] = []
  const s = createSegmenter({
    sampleRate: SR, ...opts,
    onSpeechStart: () => ev.push('start'), onDiscard: () => ev.push('discard'),
    onUtterance: (pcm, ms) => { got.push({ pcm, ms }); ev.push('utt') },
  })
  return { s, got, ev }
}
const feed = (s: ReturnType<typeof createSegmenter>, ms: number, amp: number) => { for (let i = 0; i < ms; i += 20) s.push(frame(20, amp)) }

test('vad: utterance includes preroll and hangover', () => {
  const { s, got, ev } = seg()
  feed(s, 1000, 0)
  feed(s, 500, 0.1)
  feed(s, 700, 0)
  assert.deepEqual(ev, ['start', 'utt'])
  assert.equal(got[0]!.ms, 300 + 500 + 700)
})

test('vad: short blips are discarded; silence before hangover keeps the turn', () => {
  const a = seg()
  feed(a.s, 100, 0.1); feed(a.s, 700, 0)
  assert.deepEqual(a.ev, ['start', 'discard'])
  const b = seg()
  feed(b.s, 400, 0.1); feed(b.s, 500, 0); feed(b.s, 400, 0.1); feed(b.s, 700, 0)
  assert.deepEqual(b.ev, ['start', 'utt'])
  assert.equal(b.got.length, 1)
})

test('vad: hysteresis keeps a quiet tail inside speech; configurable silence; max utterance', () => {
  const a = seg()
  feed(a.s, 400, 0.1); feed(a.s, 600, 0.01) // between off (0.009) and on (0.015)
  assert.deepEqual(a.ev, ['start'])
  const b = seg({ silenceMs: 200 })
  feed(b.s, 400, 0.1); feed(b.s, 200, 0)
  assert.deepEqual(b.ev, ['start', 'utt'])
  const c = seg({ maxUtteranceMs: 1000 })
  feed(c.s, 1500, 0.1)
  assert.equal(c.got.length, 1)
  assert.equal(c.got[0]!.ms, 1000)
})

test('vad: reset drops a partial utterance', () => {
  const { s, ev } = seg()
  feed(s, 400, 0.1); s.reset(); feed(s, 800, 0)
  assert.deepEqual(ev, ['start'])
})

test('wav: header and samples', () => {
  const w = encodeWav(new Float32Array([0, 1, -1]), 16000)
  const v = new DataView(w.buffer)
  assert.equal(new TextDecoder().decode(w.slice(0, 4)), 'RIFF')
  assert.equal(v.getUint32(24, true), 16000)
  assert.equal(v.getUint32(40, true), 6)
  assert.equal(v.getInt16(46, true), 32767)
  assert.equal(v.getInt16(48, true), -32768)
})

test('chunker: abbreviations, decimals, urls', () => {
  assert.deepEqual(chunkSentences('Dr. Smith pays 3.5 dollars, e.g. today. See https://a.com/x.html for more. Bye now!'),
    ['Dr. Smith pays 3.5 dollars,', 'e.g. today. See https://a.com/x.html for more.', 'Bye now!']) // the first chunk leaves at its first clause
})

test('chunker: first chunk eager, later short sentences merge', () => {
  const c = createSentenceChunker()
  assert.deepEqual(c.push('Sure thing, boss. '), ['Sure thing, boss.'])
  assert.deepEqual(c.push('Ok. Yes. '), [])
  assert.deepEqual(c.push('Now the longer sentence goes here. '), ['Ok. Yes. Now the longer sentence goes here.'])
  assert.deepEqual(c.flush(), [])
})

test('chunker: streams token by token and flushes the tail', () => {
  const c = createSentenceChunker()
  const out: string[] = []
  for (const t of 'Hello there, my friend. This is the tail'.match(/.{1,3}/g)!) out.push(...c.push(t))
  assert.deepEqual(out, ['Hello there, my friend.'])
  assert.deepEqual(c.flush(), ['This is the tail'])
})

test('chunker: a code fence, even split across deltas, is one spoken phrase', () => {
  const c = createSentenceChunker()
  const out: string[] = []
  for (const d of ['Here you go. ', '``', '`js\nconst a = 1. b\n``', '`\nThat is all, thanks. ']) out.push(...c.push(d))
  out.push(...c.flush())
  assert.deepEqual(out, ['Here you go.', "there's a code block in the chat.", 'That is all, thanks.'])
})

test('chunker: newline boundaries, overlong split, clean option', () => {
  assert.deepEqual(chunkSentences('# Title here for you\nBody text of reasonable size'), ['# Title here for you', 'Body text of reasonable size'])
  const long = Array(40).fill('word').join(' ') + ', ' + Array(40).fill('more').join(' ')
  const parts = chunkSentences(long, { maxChars: 200 })
  assert.ok(parts.length >= 2 && parts.every((p) => p.length <= 200))
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), long)
  assert.deepEqual(chunkSentences('**Hello there, friend.** Next: `x`.', { clean: (s) => s.replace(/[*`]/g, '') }), ['Hello there, friend.', 'Next: x.'])
  assert.deepEqual(chunkSentences('Real words here, ok. ```\ncode\n```', { clean: (s) => s.replace(/code/g, '') }), ['Real words here,', 'ok.', "there's a code block in the chat."])
})

const deferred = () => { let res!: () => void, rej!: (e: unknown) => void; const p = new Promise<void>((a, b) => { res = a; rej = b }); return { p, res, rej } }
const tick = () => new Promise((r) => setImmediate(r))

test('queue speaks prose, not markdown', async () => {
  const spoken: string[] = []
  const q = createSpeechQueue({ speak: async (t) => { spoken.push(t) } })
  q.enqueue('**Hello** there')
  await q.idle()
  assert.deepEqual(spoken, ['Hello there'])
})

test('queue: ordered, one at a time, prefetches next', async () => {
  const log: string[] = []
  const gates = new Map<string, ReturnType<typeof deferred>>()
  const q = createSpeechQueue({
    speak: (t) => { log.push('speak ' + t); const d = deferred(); gates.set(t, d); return d.p },
    prefetch: async (t) => { log.push('pre ' + t) },
    onState: (b) => log.push(b ? 'on' : 'off'),
  })
  q.enqueue('a'); q.enqueue('b'); q.enqueue('c')
  await tick()
  assert.deepEqual(log, ['on', 'speak a', 'pre b'])
  gates.get('a')!.res(); await tick()
  assert.deepEqual(log.slice(3), ['speak b', 'pre c'])
  gates.get('b')!.res(); await tick(); gates.get('c')!.res()
  await q.idle()
  assert.deepEqual(log.slice(5), ['speak c', 'off'])
  assert.equal(q.speaking, false)
})

test('queue: stop aborts current, clears pending, resolves idle', async () => {
  const spoken: string[] = []
  let aborted = false
  const q = createSpeechQueue({
    speak: (t, sig) => { spoken.push(t); return new Promise<void>((r) => sig.addEventListener('abort', () => { aborted = true; r() })) },
  })
  q.enqueue('a'); q.enqueue('b')
  await tick()
  q.stop()
  await q.idle()
  assert.ok(aborted)
  assert.deepEqual(spoken, ['a'])
  q.enqueue('c'); await tick()
  assert.deepEqual(spoken, ['a', 'c'])
})

test('queue: an error is reported and the queue continues', async () => {
  const errs: string[] = [], spoken: string[] = []
  const q = createSpeechQueue({
    speak: async (t) => { spoken.push(t); if (t === 'a') throw new Error('boom') },
    onError: (e, t) => errs.push(t + ':' + (e as Error).message),
  })
  q.enqueue('a'); q.enqueue('b')
  await q.idle()
  assert.deepEqual(spoken, ['a', 'b'])
  assert.deepEqual(errs, ['a:boom'])
})

const run = (s: TalkState, ...evs: TalkEvent[]) => {
  const actions: string[] = []
  for (const e of evs) { const r = talkReduce(s, e); s = r.state; actions.push(...r.actions.map((a) => a.type)) }
  return { s, actions }
}

test('machine: utterance sends; interrupts only when the Bot is busy', () => {
  const idle = run(createTalkState(0), { type: 'utterance', text: ' hi ' })
  assert.deepEqual(idle.actions, ['send'])
  assert.equal(idle.s.phase, 'thinking')
  const busy = run(idle.s, { type: 'utterance', text: 'wait' })
  assert.deepEqual(busy.actions, ['interrupt', 'send'])
  assert.deepEqual(run(createTalkState(0), { type: 'utterance', text: '  ' }).actions, [])
})

test('machine: echo gating and barge-in', () => {
  let s = run(createTalkState(0), { type: 'tts', playing: true }).s
  assert.equal(s.phase, 'speaking')
  const echo = run(s, { type: 'speechStart', level: 0.02, ttsPlaying: true })
  assert.deepEqual(echo.actions, [])
  assert.equal(echo.s.phase, 'speaking')
  const barge = run(s, { type: 'speechStart', level: 0.2, ttsPlaying: true })
  assert.deepEqual(barge.actions, ['stopSpeech'])
  assert.equal(barge.s.phase, 'listening')
  s = run(s, { type: 'botBusy', busy: true }).s
  assert.deepEqual(run(s, { type: 'speechStart', level: 0.2, ttsPlaying: true }).actions, ['stopSpeech', 'interrupt'])
})

test('machine: approval announced once per id', () => {
  const r = run(createTalkState(0), { type: 'approvalPending', id: 'a1' }, { type: 'approvalPending', id: 'a1' }, { type: 'approvalPending', id: 'a2' })
  assert.deepEqual(r.actions, ['say', 'say'])
})

test('machine: a pending approval pauses the call (nothing sent) until it resolves or the turn ends', () => {
  let r = run(createTalkState(0), { type: 'botBusy', busy: true }, { type: 'approvalPending', id: 'a1' })
  assert.deepEqual(r.actions, ['say'])
  assert.equal(r.s.phase, 'waiting')
  r = run(r.s, { type: 'utterance', text: 'yes, approve it' })
  assert.deepEqual(r.actions, [], 'voice never answers an approval and does not interrupt the turn')
  assert.equal(r.s.phase, 'waiting')
  r = run(r.s, { type: 'approvalResolved', id: 'a1' })
  assert.equal(r.s.phase, 'thinking')
  assert.deepEqual(run(r.s, { type: 'utterance', text: 'hello' }).actions, ['interrupt', 'send'])
  // the turn ending clears a stale approval (expired / denied elsewhere)
  r = run(createTalkState(0), { type: 'botBusy', busy: true }, { type: 'approvalPending', id: 'a2' }, { type: 'botBusy', busy: false })
  assert.equal(r.s.phase, 'listening')
  assert.deepEqual(run(r.s, { type: 'utterance', text: 'hi' }).actions, ['send'])
})

test('machine: a tool starting is activity but says nothing itself (the filler scheduler decides)', () => {
  const r = run(createTalkState(0), { type: 'toolStart', name: 'calendar_events' }, { type: 'toolStart', name: 'web_search' })
  assert.deepEqual(r.actions, [])
})

test('machine: 5 minutes of silence ends the call; activity and busy defer it', () => {
  const end = talkReduce(createTalkState(0), { type: 'tick', nowMs: 300_000 })
  assert.deepEqual(end.actions, [{ type: 'say', text: 'Ending our call' }, { type: 'end', reason: 'idle' }])
  assert.deepEqual(talkReduce(createTalkState(0), { type: 'tick', nowMs: 299_999 }).actions, [])
  const busy = run(createTalkState(0), { type: 'botBusy', busy: true }, { type: 'tick', nowMs: 400_000 })
  assert.deepEqual(busy.actions, [])
  const after = run(busy.s, { type: 'botBusy', busy: false }, { type: 'tick', nowMs: 450_000 })
  assert.deepEqual(after.actions, [])
  assert.deepEqual(talkReduce(run(after.s, { type: 'tick', nowMs: 700_000 }).s, { type: 'end', reason: 'user' }).actions, [])
})

test('machine: manual end stops speech and ends once', () => {
  const r = run(createTalkState(0), { type: 'end', reason: 'user' }, { type: 'end', reason: 'user' })
  assert.deepEqual(r.actions, ['stopSpeech', 'end'])
})

test('filler: names map, default, gate with fake clock', () => {
  assert.equal(fillerFor('calendar_events'), 'Checking your calendar')
  assert.equal(fillerFor('web_search'), 'Searching the web')
  assert.equal(fillerFor('file_read'), 'Looking at your files')
  assert.equal(fillerFor('gmail_search'), 'Checking your email')
  assert.equal(fillerFor('memory_note'), 'Working on that')
  assert.equal(fillerFor('mystery'), 'Working on that')
  let t = 0
  const g = createFillerGate(4000, () => t)
  assert.deepEqual([g.allow(), g.allow()], [true, false])
  t = 4000
  assert.equal(g.allow(), true)
})

test('pill: elapsed and label', () => {
  assert.equal(formatElapsed(192_000), '03:12')
  assert.equal(formatElapsed(0), '00:00')
  assert.equal(formatElapsed(3_723_000), '1:02:03')
  assert.equal(pillLabel('Penny', 192_000), 'Talking with Penny · 03:12')
})

test('/talk command', () => {
  let n = 0
  findCommand('talk', false)!.run('', { toggleTalk: () => n++ } as unknown as CommandEnv)
  assert.equal(n, 1)
  assert.ok(matchCommands('ta', false).some((c) => c.name === 'talk'))
})

const ent = (entryId: string, body: EntryBody, o: Partial<Entry> = {}): Entry =>
  ({ seq: 1, updatedSeq: 1, entryId, agentId: 'a', sessionId: 's', body, createdAt: 1000, ...o })
const at = (text: string, streaming: boolean): EntryBody => ({ kind: 'assistant_text', text, streaming })

test('replies: a wiped draft is a retract, not a second reading', () => {
  const r = createReplyAdapter('a', 0)
  assert.equal(r.feed(ent('e1', at('Hello there.', true), { seq: 2 })).delta, 'Hello there.')
  const w = r.feed(ent('e1', at('', false), { seq: 2 }))
  assert.equal(w.retract, true)
  assert.equal(w.delta, '')
  assert.equal(r.feed(ent('e2', at('The real reply.', false), { seq: 4 })).delta, 'The real reply.')
})

test('replies: growing assistant text is diffed into deltas, final flagged', () => {
  const r = createReplyAdapter('a', 0)
  assert.equal(r.feed(ent('e1', at('Hello ', true))).delta, 'Hello ')
  const f = r.feed(ent('e1', at('Hello there.', false)))
  assert.deepEqual([f.delta, f.final], ['there.', true])
  assert.equal(r.feed(ent('e1', at('Hello there.', false))).delta, '')
})

test('replies: ignores replays, other Bots, sub-agents, proactive output', () => {
  const r = createReplyAdapter('a', 500)
  assert.equal(r.feed(ent('e', at('old', false), { seq: 500 })).delta, '') // at or below the floor: before the call
  assert.equal(r.feed(ent('e', at('old', false), { seq: 3, createdAt: 9e12 })).delta, '') // a future-skewed clock changes nothing
  assert.equal(r.feed(ent('n', at('new', false), { seq: 501, createdAt: 1 })).delta, 'new') // a past-skewed clock changes nothing
  assert.equal(r.feed(ent('e', at('x', false), { agentId: 'b', seq: 600 })).delta, '')
  assert.equal(r.feed(ent('e', at('x', false), { authorAgentId: 'c', seq: 600 })).delta, '')
  assert.equal(r.feed(ent('e', { kind: 'assistant_text', text: 'x', streaming: false, proactive: { source: 'routine', why: 'w' } }, { seq: 600 })).delta, '')
})

test('replies: toolStart once per running tool call; approvalPending when pending', () => {
  const r = createReplyAdapter('a', 0)
  const tool = (status: 'running' | 'done'): EntryBody => ({ kind: 'tool_call', toolUseId: 't', name: 'web_search', input: {}, status, startedAt: 1 })
  assert.deepEqual(r.feed(ent('t', tool('running'))).events, [{ type: 'toolStart', name: 'web_search', input: {} }])
  assert.deepEqual(r.feed(ent('t', tool('running'))).events, [])
  assert.deepEqual(r.feed(ent('t', tool('done'))).events, [])
  const ap = r.feed(ent('p', { kind: 'approval', approvalId: 'ap1', toolUseId: 't', surface: 'box_shell', title: '', summary: '', detail: '', status: 'pending' } as EntryBody))
  assert.deepEqual(ap.events, [{ type: 'approvalPending', id: 'ap1' }])
  const done = r.feed(ent('p', { kind: 'approval', approvalId: 'ap1', toolUseId: 't', surface: 'box_shell', title: '', summary: '', detail: '', status: 'allowed' } as unknown as EntryBody))
  assert.deepEqual(done.events, [{ type: 'approvalResolved', id: 'ap1' }])
})
