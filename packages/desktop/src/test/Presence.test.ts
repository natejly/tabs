import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StatusIndicator } from '../renderer/src/components/TypingIndicator'
import type { Agent } from '@boathouse/protocol'

const agent = (id: string): Agent => ({ id, name: 'Ada', status: 'idle', isMain: false, isGroup: false, createdAt: 0, updatedAt: 0 } as unknown as Agent)

test('StatusIndicator shows shimmer line with activity label', () => {
  const html = renderToStaticMarkup(createElement(StatusIndicator, { agent: agent('a'), activity: 'Reading a file' }))
  assert.match(html, /activity-line shimmer/)
  assert.match(html, /role="status"/)
  assert.match(html, /Reading a file/)
})

test('StatusIndicator falls back to Thinking when no activity', () => {
  const html = renderToStaticMarkup(createElement(StatusIndicator, { agent: agent('a') }))
  assert.match(html, /Thinking/)
})

test('StatusIndicator falls back to Thinking for stock ack activity', () => {
  const html = renderToStaticMarkup(createElement(StatusIndicator, { agent: agent('a'), activity: 'Working on it' }))
  assert.match(html, /Thinking/)
  assert.doesNotMatch(html, /Working on it/)
})

test('StatusIndicator with onClick (the turn is over, its work still runs) is a calm status-link button with no shimmer, and keeps the lead', () => {
  const html = renderToStaticMarkup(createElement(StatusIndicator, { agent: agent('a'), label: 'Working in the background', onClick: () => {}, lead: createElement('i', { className: 'lead-x' }) }))
  assert.match(html, /<button[^>]*class="activity-line status-calm status-link"/)
  assert.doesNotMatch(html, /shimmer/)
  assert.match(html, /Working in the background/)
  assert.match(html, /<i class="lead-x"><\/i>/)
})

test('StatusIndicator on a wake with old entries and no owner turn shows no elapsed time and no No update', () => {
  const html = renderToStaticMarkup(createElement(StatusIndicator, { agent: agent('a'), entryAt: Date.now() - 3 * 3600_000 }))
  assert.match(html, />Thinking</)
  assert.doesNotMatch(html, /·|No update/)
})
