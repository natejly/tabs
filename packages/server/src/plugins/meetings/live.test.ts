import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Meeting, MeetingLive, MeetingNotesView } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import type { Transcriber } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { files } from '../files/tools.js'
import { setRetrieval } from '../retrieval/filesearch.js'
import { liveEnv, parseLive } from './live.js'
import { parseNotes } from './notesView.js'
import { setTranscriber } from './slots.js'
import { env, meetings, segments } from './store.js'

class FakeTranscriber implements Transcriber { id = 'fake'; async transcribe() { return { text: 'x' } } }
const NOW = 1_700_000_000_000

test('parseLive keeps typed cards, drops bad kinds, and falls back on an unknown source', () => {
  const r = parseLive({
    suggestions: [
      { kind: 'answer', text: ' About 40  accounts. ', source: 'From Memory: Latency' },
      { kind: 'shout', text: 'nope', source: 'x' },
      { kind: 'ask', text: 'Who owns rollback?', source: 'From a made-up place' },
      { kind: 'remind', text: '', source: 'From your notes' },
    ],
    notes: [{ tag: 'Risk', text: 'Slow queries' }, { tag: 'Whatever', text: 'x' }, { tag: 'Open', text: '' }],
  }, ['From Memory: Latency', 'From the conversation'], NOW)
  assert.deepEqual(r.suggestions.map((s) => [s.kind, s.text, s.source]), [['answer', 'About 40 accounts.', 'From Memory: Latency'], ['ask', 'Who owns rollback?', 'From the conversation']])
  assert.deepEqual(r.notes, [{ tag: 'Risk', text: 'Slow queries' }])
  assert.deepEqual(parseLive('garbage', [], NOW), { suggestions: [], notes: [] })
})

function setup() {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  setTranscriber(ctx, new FakeTranscriber())
  setRetrieval(ctx, { search: async () => [{ source: 'file', title: 'Latency.md', snippet: '40 slow accounts', score: 3, fileId: 'f1' }] })
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const req = (path: string, method = 'GET', body?: unknown) => app.request(`/api/meetings${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const start = async () => (await (await req('', 'POST', { title: 'Sync', system: 'device' })).json()) as Meeting
  const say = (id: string, seq: number, text: string) => segments(ctx).put({ id: `${id}:them:${seq}`, meetingId: id, track: 'them', seq, t0: seq * 1000, text })
  let n = 0
  claude.reviewer = () => ({ suggestions: [{ kind: 'answer', text: `Answer ${++n}`, source: 'From your files: Latency.md' }], notes: [{ tag: 'Open', text: `Note ${n}` }] })
  return { ctx, claude, req, start, say, cleanup }
}

test('live: one Background-model call, typed cards, rate limited and skipped when nothing changed', async () => {
  const s = setup()
  const real = { now: env.now }, gap = liveEnv.minGapMs
  let t = NOW
  env.now = () => t
  try {
    const m = await s.start()
    s.say(m.id, 0, 'how many accounts are slow?')
    const post = async () => (await (await s.req(`/${m.id}/live`, 'POST')).json()) as MeetingLive
    const a = await post()
    assert.equal(s.claude.reviews.length, 1)
    assert.deepEqual(a.suggestions.map((x) => [x.kind, x.text, x.source]), [['answer', 'Answer 1', 'From your files: Latency.md']])
    assert.match(s.claude.reviews[0]!.user, /how many accounts are slow/)
    assert.match(s.claude.reviews[0]!.user, /<sources>[\s\S]*From your files: Latency\.md/)
    // nothing new said: no call, not flagged as limited
    t += 1000
    const b = await post()
    assert.equal(s.claude.reviews.length, 1)
    assert.equal(b.limited, undefined)
    // new speech inside the gap: held back, last result served, flagged
    s.say(m.id, 1, 'and the rollback plan?')
    t += 1000
    const c = await post()
    assert.equal(s.claude.reviews.length, 1)
    assert.equal(c.limited, true)
    // after the gap: a second call; the earlier card stays, the new one is on top, previous cards are sent so they are not repeated
    t += gap
    const d = await post()
    assert.equal(s.claude.reviews.length, 2)
    assert.deepEqual(d.suggestions.map((x) => x.text), ['Answer 2', 'Answer 1'])
    assert.match(s.claude.reviews[1]!.user, /Already suggested:\n- Answer 1/)
    assert.equal(s.claude.reviews[1]!.model, s.ctx.settings.lowModel(s.ctx.agents.get(m.agentId)))
    assert.deepEqual(d.notes, [{ tag: 'Open', text: 'Note 2' }])
  } finally {
    env.now = real.now
    s.cleanup()
  }
})

test('live: only for a recording meeting; a failing model is a 502 and is not retried inside the gap', async () => {
  const s = setup()
  const m = await s.start()
  s.say(m.id, 0, 'hello there')
  s.claude.reviewer = () => { throw new Error('no key') }
  const r = await s.req(`/${m.id}/live`, 'POST')
  assert.equal(r.status, 502)
  s.say(m.id, 1, 'more words')
  const again = await s.req(`/${m.id}/live`, 'POST')
  assert.equal(again.status, 200)
  assert.equal(s.claude.reviews.length, 1)
  meetings(s.ctx).put({ ...meetings(s.ctx).get(m.id)!, state: 'ended' })
  assert.equal((await s.req(`/${m.id}/live`, 'POST')).status, 409)
  s.cleanup()
})

const MD = `# Product sync

## Summary
The beta can ship before the 20th if search holds.
Marcus is on slow queries.

## Notes
- my line

## Decisions
- Cut the product tour. [10:22](meeting:abc?t=1320000)
- Not discussed

## Action items
- [ ] Dana: finish the empty states, by Monday [10:22](meeting:abc?t=1320000)
- [x] Marcus: ship the index change
- [ ] Write the rollback plan

## Open questions
- Who owns the rollback plan?
`

test('parseNotes splits the sections, drops transcript links and "Not discussed", reads owner and due', () => {
  const v = parseNotes(MD)
  assert.equal(v.summary, 'The beta can ship before the 20th if search holds. Marcus is on slow queries.')
  assert.deepEqual(v.decisions, ['Cut the product tour.'])
  assert.deepEqual(v.actions, [
    { text: 'finish the empty states', owner: 'Dana', due: 'Monday', done: false },
    { text: 'ship the index change', owner: 'Marcus', done: true },
    { text: 'Write the rollback plan', done: false },
  ])
  assert.deepEqual(v.questions, ['Who owns the rollback plan?'])
  assert.deepEqual(parseNotes('no sections here'), { summary: '', decisions: [], actions: [], questions: [] })
})

test('notes-view reads the notes file; brief saves the sections to the Bot library, once', async () => {
  const s = setup()
  const m = await s.start()
  assert.equal((await s.req(`/${m.id}/notes-view`)).status, 409)
  const { writeMeetingFile } = await import('./summarize.js')
  const rec = meetings(s.ctx).get(m.id)!
  const f = writeMeetingFile(s.ctx, rec, MD)
  meetings(s.ctx).put({ ...rec, state: 'ended', fileId: f.id })
  const v = (await (await s.req(`/${m.id}/notes-view`)).json()) as MeetingNotesView
  assert.equal(v.fileId, f.id)
  assert.equal(v.actions[0]!.owner, 'Dana')
  const one = (await (await s.req(`/${m.id}/brief`, 'POST')).json()) as { fileId: string; path: string }
  const two = (await (await s.req(`/${m.id}/brief`, 'POST')).json()) as { fileId: string }
  assert.equal(one.fileId, two.fileId)
  assert.notEqual(one.fileId, f.id)
  assert.match(one.path, /\(brief\)\.md$/)
  const text = files(s.ctx).get(one.fileId)!.text!
  assert.match(text, /## Action items\n- \[ \] Dana: finish the empty states, by Monday\n- \[x\] Marcus: ship the index change/)
  assert.doesNotMatch(text, /meeting:/)
  s.cleanup()
})
