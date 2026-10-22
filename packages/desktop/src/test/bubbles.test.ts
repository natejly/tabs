import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry } from '@grokbot/protocol'
import { Markdown } from '../renderer/src/components/Markdown'
import { BubbleWrap } from '../renderer/src/components/entries/BubbleWrap'
import { bubbleRuns, bubblesOn } from '../renderer/src/lib/bubbles'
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

test('bubble markup wraps markdown and a code block; tail carries the time', () => {
  const md = createElement(Markdown, { text: 'Hello **world**\n\n```js\nconst x = 1\n```' })
  const on = renderToStaticMarkup(createElement(BubbleWrap, { side: 'agent', tail: true, at: 0, children: md }))
  assert.match(on, /class="bub bub-agent bub-tail"/)
  assert.match(on, /<strong>world<\/strong>/)
  assert.match(on, /codeblock/)
  assert.match(on, /<time class="bub-time"/)
  const mid = renderToStaticMarkup(createElement(BubbleWrap, { side: 'agent', tail: false, at: 0, children: md }))
  assert.doesNotMatch(mid, /bub-tail|<time/)
  // Off: Chat renders the bare markup with no wrapper, so the legacy output is exactly the child.
  assert.doesNotMatch(renderToStaticMarkup(md), /bub/)
})
