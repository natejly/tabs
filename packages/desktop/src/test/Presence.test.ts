import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PresenceView } from '../renderer/src/components/Presence'

const agent = (status: 'idle' | 'thinking' | 'working') => ({ id: 'a', name: 'Ada', status })
const html = (advancedMode: boolean, status: 'idle' | 'thinking' | 'working', line?: string) =>
  renderToStaticMarkup(createElement(PresenceView, { agent: agent(status), advancedMode, line, live: status !== 'idle', out: false }))

test('normal mode shows the working mark and the shimmer line', () => {
  const on = html(false, 'working', 'Reading a file')
  assert.match(on, /working-mark/)
  assert.match(on, /class="activity-line shimmer"/)
  assert.match(on, /role="status"/)
  assert.match(on, /Reading a file/)
  assert.doesNotMatch(on, /rower/)
  const bare = html(false, 'working')
  assert.match(bare, /working-mark/)
  assert.doesNotMatch(bare, /activity-line/)
  assert.equal(html(false, 'idle', 'Reading a file'), '')
})

test('normal mode hides a stock status line and keeps the boat until the reply', () => {
  for (const line of ['Working on it', 'On it.', 'Checking now', 'Working on it in the main chat']) {
    const on = html(false, 'working', line)
    assert.match(on, /working-mark/, line)
    assert.doesNotMatch(on, /activity-line/, line)
    assert.doesNotMatch(on, /Working on it|On it|Checking now/, line)
  }
  assert.equal(html(false, 'idle', 'Working on it'), '')
  const kept = html(true, 'working', 'Working on it')
  assert.match(kept, /rower/)
  assert.match(kept, /Working on it/)
})

test('tweaker mode keeps the rower and the line', () => {
  const on = html(true, 'working', 'Reading a file')
  assert.match(on, /rower/)
  assert.match(on, /activity-line shimmer/)
  assert.match(on, /Reading a file/)
  assert.doesNotMatch(on, /working-mark/)
})
