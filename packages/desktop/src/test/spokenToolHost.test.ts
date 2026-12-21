import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { spokenText } from '../renderer/src/plugins/voice/spoken'

const R = join(import.meta.dirname, '../renderer/src')
const speak = (o: Record<string, unknown> = {}, text = 'Hello there'): Entry => ({ entryId: 'e1', agentId: 'bot', createdAt: 2000, body: { kind: 'tool_call', name: 'voice_speak', status: 'done', input: { text } }, ...o }) as unknown as Entry

test('SpokenToolHost opens no stream of its own: it hears the global stream through the bus', () => {
  const host = readFileSync(join(R, 'plugins/voice/SpokenToolHost.tsx'), 'utf8')
  assert.doesNotMatch(host, /useEvents/)
  assert.match(host, /on\('entry'/)
  assert.match(readFileSync(join(R, 'context.tsx'), 'utf8'), /emit\('entry', e\)/)
})

test('a voice_speak entry from the selected Bot is read; other Bots, author agents, replays and repeats are not', () => {
  const done = new Set<string>()
  assert.equal(spokenText(speak({ agentId: 'other' }), 'bot', 1000, done), null, 'another Bot')
  assert.equal(spokenText(speak({ authorAgentId: 'helper' }), 'bot', 1000, done), null, 'an author agent')
  assert.equal(spokenText(speak({ createdAt: 500 }), 'bot', 1000, done), null, 'created before the mount')
  assert.equal(spokenText(speak(), undefined, 1000, done), null, 'no Bot selected')
  assert.equal(spokenText(speak({ entryId: 'e2' }, '   '), 'bot', 1000, done), null, 'empty words')
  assert.equal(spokenText(speak(), 'bot', 1000, new Set()) , 'Hello there')
  assert.equal(spokenText(speak(), 'bot', 1000, done), 'Hello there')
  assert.equal(spokenText(speak(), 'bot', 1000, done), null, 'played once')
})
