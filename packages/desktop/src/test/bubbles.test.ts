import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry } from '@boathouse/protocol'
import { ChatEntries, FeedbackBar, QuoteLine, ReactionBar, ReactionPills } from '../renderer/src/components/entries/reactions'
import { BubbleWrap } from '../renderer/src/components/entries/BubbleWrap'
import { bubbleRuns, bubblesOn, sideOf } from '../renderer/src/lib/bubbles'
import type { RenderItem } from '../renderer/src/lib/groupEntries'

test('bubblesOn resolves auto against Tweaker mode', () => {
  assert.equal(bubblesOn('auto', false), true)
  assert.equal(bubblesOn('auto', true), false)
  assert.equal(bubblesOn(undefined, false), true)
  assert.equal(bubblesOn('on', true), true)
  assert.equal(bubblesOn('off', false), false)
})

const entry = (id: string, body: object) => ({ entryId: id, agentId: 'a', createdAt: 1, body }) as unknown as Entry
const item = (id: string, body: object): RenderItem => ({ type: 'entry', entry: entry(id, body) })
const agent = (id: string) => item(id, { kind: 'assistant_text', text: 'hi' })
const user = (id: string) => item(id, { kind: 'user_message', text: 'yo', initiator: 'user' })
const tools: RenderItem = { type: 'tools', entries: [], summary: '' }

test('only the last bubble of a run gets the tail; folds do not break a run', () => {
  const runs = bubbleRuns([user('1'), agent('2'), tools, agent('3'), item('4', { kind: 'widget' }), agent('5'), user('6')])
  assert.deepEqual(runs.map((r) => r.side), ['user', 'agent', null, 'agent', null, 'agent', 'user'])
  assert.deepEqual(runs.map((r) => r.tail), [true, false, false, true, false, true, true])
})

test('bubble markup wraps its child; tail carries the time', () => {
  const md = createElement('div', { className: 'assistant' }, createElement('strong', null, 'world'))
  const on = renderToStaticMarkup(createElement(BubbleWrap, { side: 'agent', tail: true, at: 0, children: md }))
  assert.match(on, /class="bub bub-agent bub-tail"/)
  assert.match(on, /<strong>world<\/strong>/)
  assert.match(on, /<time class="bub-time"/)
  const mid = renderToStaticMarkup(createElement(BubbleWrap, { side: 'agent', tail: false, at: 0, children: md }))
  assert.doesNotMatch(mid, /bub-tail|<time/)
  // Off: Chat renders the bare markup with no wrapper, so the legacy output is exactly the child.
  assert.doesNotMatch(renderToStaticMarkup(md), /bub/)
})

test('cards (question, canvas, genui, approval) are never bubbles and end a run', () => {
  const cards = [
    item('w', { kind: 'widget', pluginId: 'core', type: 'core.choice', data: {}, fallback: '', state: 'open' }),
    item('c', { kind: 'artifact', type: 'canvas', id: 'c1' }),
    item('u', { kind: 'artifact', type: 'ui', id: 'u1' }),
    item('p', { kind: 'approval', status: 'pending' }),
  ]
  for (const c of cards) {
    assert.equal(sideOf(c), null)
    const runs = bubbleRuns([agent('a'), c, agent('b')])
    assert.deepEqual(runs.map((r) => r.side), ['agent', null, 'agent'])
    assert.deepEqual(runs.map((r) => r.tail), [true, false, true])
  }
})

test('reactions, quote and reply bar render inside a bubble', () => {
  const target = entry('t', { kind: 'user_message', text: 'earlier question', initiator: 'user' })
  const e = entry('m', { kind: 'assistant_text', text: 'answer' })
  const reactions = [{ emoji: '👍', by: 'owner' }, { emoji: '❤️', by: 'bot' }] as never
  const inner = createElement('div', { className: 'assistant msg' },
    createElement(QuoteLine, { replyTo: 't' }),
    createElement(ReactionPills, { entry: e, reactions }),
    createElement(ReactionBar, { entry: e, reactions, quote: 'answer' }))
  const html = renderToStaticMarkup(createElement(ChatEntries.Provider, { value: { entries: [target], stopIds: new Set<string>() } },
    createElement(BubbleWrap, { side: 'agent', tail: true, at: 0, children: inner })))
  assert.match(html, /class="bub bub-agent bub-tail"/)
  assert.match(html, /class="quote-line truncate"[^>]*>earlier question</)
  assert.match(html, /reaction-pill mine/)
  assert.match(html, /reaction-pill bot/)
  assert.match(html, /class="reaction-bar" role="toolbar"/)
  assert.match(html, /class="reply-btn" aria-label="Reply"/)
})

test('feedback bar offers thumbs and a note field is not required to render', () => {
  const e = entry('m', { kind: 'assistant_text', text: 'answer', streaming: false })
  const html = renderToStaticMarkup(createElement(FeedbackBar, { entry: e }))
  assert.match(html, /aria-label="Thumbs up"/)
  assert.match(html, /aria-label="Thumbs down"/)
  assert.doesNotMatch(html, /What was wrong/)
})
