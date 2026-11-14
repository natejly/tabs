import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContextResponse } from '@boathouse/protocol'
import { ContextMeter } from '../renderer/src/components/ContextPanel'
import { groupManifest, isOn, legendRows, pctOf, switchPatch, targetOf, tocRows } from '../renderer/src/lib/ctxpanel'

const src = (id: string, tokens: number, cachedTokens = 0) => ({ id, label: id, group: 'plugin' as const, kind: 'system' as const, tokens, cachedTokens })

test('meter: header, bar widths follow the window share, legend tags cached rows', () => {
  const ctx: ContextResponse = {
    model: 'claude-sonnet-4-5', window: 200_000, used: 80_000, cachedPct: 0, breakdown: [], lastTurnAt: null, free: 120_000,
    sources: [
      { id: 'system', label: 'System persona', group: 'system', kind: 'system', tokens: 10_000, cachedTokens: 10_000 },
      { id: 'history', label: 'Conversation', group: 'conversation', kind: 'chat', tokens: 20_000, cachedTokens: 5_000 },
    ],
    compaction: { turns: 4, before: 120_000, after: 8_000, sources: [] },
  }
  const html = renderToStaticMarkup(createElement(ContextMeter, { ctx }))
  assert.match(html, /<strong>40%<\/strong>/)
  assert.match(html, /80k \/ 200k/)
  assert.match(html, /class="g-system" style="width:5%"/)
  assert.match(html, /class="g-conversation" style="width:10%"/)
  assert.equal(html.split('>cached<').length - 1, 1)
  assert.match(html, /Summarized 4 turns: 120k -&gt; 8k/)
})
test('pctOf: small shares keep one decimal', () => {
  assert.equal(pctOf(10_000, 1_000_000), '1%')
  assert.equal(pctOf(4_000, 1_000_000), '0.4%')
  assert.equal(pctOf(80_000, 200_000), '40%')
  assert.equal(pctOf(5, 0), '0%')
})
test('legendRows: memory and tools collapse to one row each, others stay per source', () => {
  const k = (id: string, kind: 'memory' | 'tools' | 'files', tokens: number, cachedTokens = 0) => ({ ...src(id, tokens, cachedTokens), kind })
  const rows = legendRows([k('m1', 'memory', 10, 10), k('f1', 'files', 5), k('m2', 'memory', 20, 5), k('t1', 'tools', 7), k('t2', 'tools', 3), k('z', 'files', 0)])
  assert.deepEqual(rows.map((r) => [r.id, r.label, r.tokens, r.cachedTokens]), [['m1', 'Memories', 30, 15], ['f1', 'f1', 5, 0], ['t1', 'Tools', 10, 0]])
  assert.deepEqual(rows[0]!.ids, ['m1', 'm2'])
})
test('targetOf: files and canvases open beside, memory goes to Details, searches go nowhere', () => {
  const it = (kind: string) => ({ kind, id: '1', label: 'L', how: 'opened' as const })
  assert.deepEqual(targetOf(it('canvas')), { t: 'beside', item: { type: 'canvas', id: '1', title: 'L' } })
  assert.equal(targetOf(it('file'))!.t, 'beside')
  assert.deepEqual(targetOf(it('memory')), { t: 'tab', tab: 'Details' })
  assert.deepEqual(targetOf(it('tool')), { t: 'go', to: 'settings:connections' })
  assert.equal(targetOf(it('search')), null)
})
test('groupManifest: injected first, empty groups dropped', () => {
  const m = [{ kind: 'file', id: 'a', label: 'a', how: 'opened' as const }, { kind: 'memory', id: 'b', label: 'b', how: 'injected' as const }]
  assert.deepEqual(groupManifest(m).map((g) => g.how), ['injected', 'opened'])
  assert.deepEqual(groupManifest([m[0]!]).map((g) => g.how), ['opened'])
})
test('scope switches: off sets 0 for this chat, on removes the override', () => {
  assert.deepEqual(switchPatch('ownWakeLines', false), { ownWakeLines: 0 })
  assert.deepEqual(switchPatch('ownWakeLines', true), { ownWakeLines: null })
  assert.equal(isOn({ ownWakeLines: 0 }, 'ownWakeLines'), false)
  assert.equal(isOn({ ownWakeLines: 96 }, 'ownWakeLines'), true)
})
test('tocRows: groups sources by kind, skips empty kinds, always appends manifest/request/scope', () => {
  const s = (id: string, kind: 'system' | 'chat' | 'memory') => ({ id, label: id, group: 'plugin' as const, kind, tokens: 100, cachedTokens: 0 })
  const rows = tocRows([s('a', 'system'), s('b', 'system'), s('c', 'chat')], 1000, 3)
  assert.equal(rows.find((r) => r.kind === 'system')?.count, 2)
  assert.equal(rows.find((r) => r.kind === 'system')?.tokens, 200)
  assert.equal(rows.find((r) => r.kind === 'chat')?.count, 1)
  assert.equal(rows.find((r) => r.kind === 'memory'), undefined) // no memory sources
  assert.equal(rows.find((r) => r.kind === 'manifest')?.count, 3)
  assert.equal(rows.find((r) => r.kind === 'request')?.label, 'Request')
  assert.equal(rows.find((r) => r.kind === 'scope')?.label, 'Scope')
})
