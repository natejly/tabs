import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { BOT_NAME_GAP_MS, nameHeads, senderRuns } from '../renderer/src/lib/bubbles'
import type { RenderItem } from '../renderer/src/lib/groupEntries'

const item = (id: string, body: object, at = 0, author?: string): RenderItem => ({ type: 'entry', entry: { entryId: id, agentId: 'a', authorAgentId: author, createdAt: at, body } as unknown as Entry })
const bot = (id: string, at = 0, author?: string) => item(id, { kind: 'assistant_text', text: 'hi' }, at, author)
const user = (id: string, at = 0) => item(id, { kind: 'user_message', text: 'yo', initiator: 'user' }, at)
const tools: RenderItem = { type: 'tools', entries: [], summary: '' }
const firsts = (items: RenderItem[], gap?: number) => senderRuns(items, gap).map((r) => r.first)

test('Bot names: only the first message of a run of one Bot is labelled', () => {
  assert.deepEqual(firsts([bot('1'), bot('2'), bot('3')], BOT_NAME_GAP_MS), [true, false, false])
})

test('Bot names: tool folds and thinking inside a run do not start a new one', () => {
  assert.deepEqual(firsts([bot('1'), tools, item('t', { kind: 'thinking' }), bot('2')], BOT_NAME_GAP_MS), [true, false, false, false])
})

test('Bot names: an owner message starts a new run, and the owner has no label', () => {
  const r = senderRuns([bot('1'), user('2'), bot('3')], BOT_NAME_GAP_MS)
  assert.deepEqual(r.map((x) => x.sender), ['a', null, 'a'])
  assert.deepEqual(r.map((x) => x.first), [true, false, true])
})

test('Bot names: a long pause starts a new run, a short one does not, and without a gap only the speaker matters', () => {
  const quiet = [bot('1', 0), bot('2', BOT_NAME_GAP_MS + 1)]
  assert.deepEqual(firsts(quiet, BOT_NAME_GAP_MS), [true, true])
  assert.deepEqual(firsts([bot('1', 0), bot('2', BOT_NAME_GAP_MS)], BOT_NAME_GAP_MS), [true, false])
  assert.deepEqual(firsts(quiet), [true, false]) // crew chats pass no gap
})

test('Bot names: a different Bot speaking opens its own run', () => {
  assert.deepEqual(firsts([bot('1'), bot('2', 0, 'b'), bot('3', 0, 'b'), bot('4')], BOT_NAME_GAP_MS), [true, true, false, true])
})

const fold = (id: string): RenderItem => ({ type: 'tools', entries: [{ entryId: id, agentId: 'a', createdAt: 0, body: { kind: 'tool_call' } } as unknown as Entry], summary: '' })
const heads = (items: RenderItem[]) => [...nameHeads(items, BOT_NAME_GAP_MS).keys()]

test('Bot names: a tool-first turn is headed by the name above its first tool row', () => {
  assert.deepEqual(heads([user('1'), fold('t1'), fold('t2'), bot('2')]), [1])
  assert.deepEqual(heads([user('1'), fold('t1'), bot('2'), user('3'), fold('t2'), bot('4')]), [1, 4])
})

test('Bot names: with tool calls hidden the name sits above the first visible item', () => {
  assert.deepEqual(heads([user('1'), bot('2')]), [1])
  assert.deepEqual(heads([user('1'), item('th', { kind: 'thinking' }), bot('2')]), [1])
})

test('Bot names: tools after the Bot\'s own message stay in its run, and a running tool-only turn is already headed', () => {
  assert.deepEqual(heads([user('1'), bot('2'), fold('t1'), bot('3')]), [1])
  assert.deepEqual(heads([user('1'), fold('t1')]), [1])
  assert.deepEqual(heads([bot('1')]), [0])
})
