import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContextResponse } from '@boathouse/protocol'
import { ContextMeter } from '../renderer/src/components/ContextPanel'
import { contextTiles, groupManifest, isOn, legendRows, pickTile, switchPatch, targetOf, windowUsed } from '../renderer/src/lib/ctxpanel'

const src = (id: string, tokens: number, cachedTokens = 0) => ({ id, label: id, group: 'plugin' as const, kind: 'system' as const, tokens, cachedTokens })

test('tiles: area follows tokens; a click selects that kind\'s rows', () => {
  const ctx: ContextResponse = {
    model: 'claude-sonnet-4-5', window: 200_000, used: 80_000, cachedPct: 0, breakdown: [], lastTurnAt: null, free: 120_000,
    sources: [
      { id: 'system', label: 'System persona', group: 'system', kind: 'system', tokens: 10_000, cachedTokens: 10_000 },
      { id: 'history', label: 'Conversation', group: 'conversation', kind: 'chat', tokens: 20_000, cachedTokens: 5_000 },
      { id: 'latest', label: 'Latest message', group: 'message', kind: 'chat', tokens: 2_000, cachedTokens: 0 },
      { id: 'summary:b1', label: 'Summary b1', group: 'conversation', kind: 'summary', tokens: 8_000, cachedTokens: 8_000, blockId: 'b1' },
    ],
    compaction: { turns: 4, before: 120_000, after: 8_000, sources: [] },
  }
  const tiles = contextTiles(ctx)
  const area = (t: { w: number; h: number }) => t.w * t.h
  const total = tiles.reduce((n, t) => n + area(t), 0)
  assert.ok(Math.abs(total - 10_000) < 1, `area ${total}`)
  const weight = tiles.reduce((n, t) => n + t.tokens, 0)
  for (const t of tiles) assert.ok(Math.abs(area(t) / 10_000 - t.tokens / weight) < 0.001, t.id)
  const chat = tiles.find((t) => t.id === 'chat')!
  assert.deepEqual(chat.rows, ['history', 'latest'])
  assert.equal(chat.tokens, 22_000)
  assert.deepEqual(pickTile(chat), { row: 'cp-src-history' })
  assert.deepEqual(pickTile(tiles.find((t) => t.blockId === 'b1')!), { row: 'cp-src-summary:b1', blockId: 'b1' })
  const html = renderToStaticMarkup(createElement(ContextMeter, {
    ctx, selected: 'chat', onSelect() {},
    block: { id: 'b1', summary: 'We chose the north road', range: 'm00000-m00001', tokens: 8, text: '', children: [] },
  }))
  assert.match(html, /40% of 200k/)
  assert.match(html, /claude-sonnet-4-5 · 80k used/)
  assert.doesNotMatch(html, /class="cm-tile k-free"/)
  assert.match(html, /Summarized 4 turns: 120k -&gt; 8k/)
  assert.match(html, new RegExp(`width:${Math.round(chat.w * 100) / 100}%`))
  assert.match(html, /data-row="cp-src-history"/)
  assert.match(html, /id="cp-src-history"/)
  assert.match(html, /id="cp-src-latest"/)
  assert.equal(html.split('data-selected="true"').length - 1, 2)
  assert.match(html, /data-block="b1"/)
  assert.match(html, /We chose the north road/)
  assert.match(html, /cm-cache/)
  assert.equal(tiles.some((t) => t.kind === 'free'), false)
})
test('a small context share is the whole map, labeled against the window', () => {
  assert.equal(windowUsed(10_000, 1_000_000), '1% of 1M')
  assert.equal(windowUsed(4_000, 1_000_000), '0.4% of 1M')
  const tiles = contextTiles({
    sources: [{ id: 'system', label: 'System', group: 'system', kind: 'system', tokens: 10_000, cachedTokens: 0 }],
    free: 990_000,
  })
  assert.equal(tiles.length, 1)
  assert.ok(Math.abs(tiles[0]!.w * tiles[0]!.h - 10_000) < 1)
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
  assert.deepEqual(targetOf(it('tool')), { t: 'go', to: 'settings:apps' })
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
