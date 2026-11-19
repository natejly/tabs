import type { MeetingSegment } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstLine, newOthers, newQuestions, parseSse, questionText, rateLimiter, shareNote } from '../renderer/src/lib/overlay/feed'

const seg = (id: string, track: 'me' | 'them', t0: number, text: string, t1?: number): MeetingSegment => ({ id, meetingId: 'm', track, seq: 0, t0, text, t1 })

test('newQuestions: unseen them-questions only, in order', () => {
  const s = [seg('a', 'them', 0, 'What is the plan?'), seg('b', 'me', 1, 'Why?'), seg('c', 'them', 2, 'ok thanks'), seg('d', 'them', 3, 'how do we ship'), seg('e', 'them', 4, 'Is it done?')]
  assert.deepEqual(newQuestions(s, new Set(['e'])).map((x) => x.id), ['a', 'd'])
})

test('questionText joins the previous them line within 20 s', () => {
  const s = [seg('a', 'them', 0, 'So about pricing', 5000), seg('b', 'me', 6000, 'hm'), seg('c', 'them', 10_000, 'what do you think?'), seg('d', 'them', 60_000, 'and timing?')]
  assert.equal(questionText(s, s[2]!), 'So about pricing what do you think?')
  assert.equal(questionText(s, s[3]!), 'and timing?')
})

test('parseSse splits events, ignores comments, keeps the partial tail', () => {
  const r = parseSse(': hi\n\ndata: {"sources":[]}\n\ndata: {"t":"a"}\n\ndata: {"t":"b')
  assert.deepEqual(r.events, [{ sources: [] }, { t: 'a' }])
  assert.equal(r.rest, 'data: {"t":"b')
  const r2 = parseSse(r.rest + '"}\n\ndata: {"done":true,"model":"m"}\n\n')
  assert.deepEqual(r2.events, [{ t: 'b' }, { done: true, model: 'm' }])
  assert.equal(r2.rest, '')
})

test('rateLimiter allows once per window', () => {
  let t = 1000
  const ok = rateLimiter(8000, () => t)
  assert.equal(ok(), true)
  t += 7999
  assert.equal(ok(), false)
  t += 1
  assert.equal(ok(), true)
})

test('firstLine strips bullets and headings and caps length', () => {
  assert.equal(firstLine('\n## Title\n- one'), 'Title')
  assert.equal(firstLine('- say this\n- or that'), 'say this')
  assert.equal(firstLine(''), '')
  assert.equal(firstLine('x'.repeat(300)).length, 120)
})

test('shareNote replaces the visible footer when hiding is on', () => {
  assert.equal(shareNote(false), 'Visible in screen shares.')
  assert.equal(shareNote(true), 'Hidden from screen share')
})

test('newOthers: unseen them lines the regex did not flag', () => {
  const s = [seg('a', 'them', 0, 'walk me through the plan'), seg('b', 'them', 1, 'what is the plan'), seg('c', 'me', 2, 'ok'), seg('d', 'them', 3, 'sure')]
  assert.deepEqual(newOthers(s, new Set(['d'])).map((x) => x.id), ['a'])
})

test('rateLimiter.release gives the slot back', () => {
  const ok = rateLimiter(8000, () => 1000)
  assert.equal(ok(), true)
  assert.equal(ok(), false)
  ok.release()
  assert.equal(ok(), true)
})
