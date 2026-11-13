import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatIdentity } from '../renderer/src/ui'

const agent = (id: string, name: string) => ({ id, name, status: 'idle' as const, isMain: false })
const render = (a: ReturnType<typeof agent>) => renderToStaticMarkup(createElement(ChatIdentity, { agent: a }))

test('ChatIdentity renders avatar, name and aria-label', () => {
  const html = render(agent('a', 'Ada'))
  assert.match(html, /data-testid="chat-identity"/)
  assert.match(html, /aria-label="Ada"/)
  assert.match(html, /chat-id-name[^>]*>Ada</)
  assert.match(html, /<svg/)
})

test('ChatIdentity follows the active Bot', () => {
  const html = render(agent('b', 'Bea'))
  assert.match(html, /Bea/)
  assert.doesNotMatch(html, /Ada/)
})

test('ChatIdentity has no status sub-text under the name', () => {
  const html = render(agent('a', 'Ada'))
  assert.doesNotMatch(html, /chat-id-call|ready when you are|Easy oar/)
})
