import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Msg } from './claude.js'
import { guardContext, trimOldTurns } from './contextguard.js'
import { buildPrompt } from './plugins/cli-chat/prompt.js'
import { nudgeAt } from './plugins/ctxtree/tree.js'
import { chunk } from './plugins/retrieval/chunk.js'

const u = (text: string): Msg => ({ role: 'user', content: [{ type: 'text', text }] })
const a = (text: string): Msg => ({ role: 'assistant', content: [{ type: 'text', text }] })

test('the fold threshold follows the model window', () => {
  assert.equal(nudgeAt(undefined), 40_000)
  assert.equal(nudgeAt(1_000_000), 40_000)
  assert.equal(nudgeAt(32_768), 4_915)
  assert.equal(nudgeAt(8_000), 4_000)
})

test('buildPrompt drops the oldest open messages before the leading summary pairs', () => {
  const msgs = [u('<ctx id="b1" tier="1" range="m00000-m00001"/> folded'), a('<ctx id="b1">\nSUMMARY-KEEP\n</ctx>'), ...Array.from({ length: 12 }, (_, i) => [u(`q${i} ${'x'.repeat(10_000)}`), a(`r${i}`)]).flat(), u('last question')]
  const p = buildPrompt({ system: 'sys', messages: msgs, tools: false })
  assert.ok(p.includes('SUMMARY-KEEP') && p.includes('last question') && !p.includes('q0 '))
})

test('trimOldTurns keeps the summaries and the current turn and drops the oldest turns', () => {
  const msgs = [u('<ctx id="b1"/>'), a('<ctx id="b1">s</ctx>'), u('old ' + 'x'.repeat(4000)), a('r'), u('mid ' + 'x'.repeat(4000)), a('r'), u('now')]
  const out = trimOldTurns(msgs, 500)!
  assert.deepEqual(out.map((m) => (m.content as { text: string }[])[0]!.text.slice(0, 3)), ['<ct', '<ct', 'now'])
  assert.equal(trimOldTurns([u('only')], 10), undefined)
})

test('request-time clearing runs until under the trigger and persists the cleared ids', () => {
  const big = 'x'.repeat(4000)
  const msgs: Msg[] = [u('go'), ...Array.from({ length: 10 }, (_, i) => [{ role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: big }] }] as Msg[]).flat()]
  let saved: string[] = []
  const g = guardContext(msgs, { sessionId: 'cb1', mode: 'pressure', window: 1_000_000, trigger: 4000, keep: 2, atLeast: 1000, overhead: 0, persist: { load: () => [], save: (ids) => { saved = ids } } })
  assert.ok(g.est <= 4000 && g.cleared > 1)
  assert.equal(saved.length, g.cleared)
})

test('chunks stay under the embedder window for dense CJK text', () => {
  const cjk = '漢字'.repeat(1000)
  for (const c of chunk('text', 't', cjk)) assert.ok(c.text.length <= 1800, String(c.text.length))
})
