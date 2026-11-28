import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MemoryLine } from '@boathouse/protocol'
import { afterMemoryAdd, memoryOver, MEMORY_MAX, asViewLine, conflicts, filterSummary, lineMatches, memoriesFromBody, memoryDay, memoryMeta, parseSummaryNodes, rangeLabel, summaryTree, treeFromBody, visibleConflicts } from '../renderer/src/lib/memoryView'

const line = (id: string, text: string, o: Partial<MemoryLine> & { supersededBy?: string; contradicts?: string; contradiction?: string } = {}): MemoryLine =>
  ({ id, agentId: 'a', index: 0, text, createdAt: new Date(2026, 9, 24, 12).getTime(), scope: 'bot', ...o })

test('day and meta are the log date plus source', () => {
  assert.equal(memoryDay(new Date(2026, 9, 24, 20, 30).getTime()), '2026-10-24')
  assert.equal(memoryDay(Number.NaN), '')
  assert.equal(memoryMeta(line('a:0', 'Oat milk', { source: 'owner' })), '2026-10-24 · owner')
  assert.equal(memoryMeta(line('a:1', 'No source')), '2026-10-24')
})

test('search matches text, source, and date', () => {
  const row = line('a:0', 'Prefers oat milk', { source: 'mcp:acme' })
  assert.equal(lineMatches(row, 'OAT'), true)
  assert.equal(lineMatches(row, 'acme'), true)
  assert.equal(lineMatches(row, '2026-10'), true)
  assert.equal(lineMatches(row, 'tea'), false)
  assert.equal(lineMatches(row, '  '), true)
})

test('asViewLine keeps supersede fields and the contradiction alias', () => {
  const sup = asViewLine(line('a:0', 'old', { supersededBy: 'a:1' }))
  assert.equal(sup.supersededBy, 'a:1')
  const con = asViewLine(line('a:0', 'left', { contradiction: 'a:2' } as never))
  assert.equal(con.contradicts, 'a:2')
  assert.equal(asViewLine(line('a:0', 'plain')).contradicts, undefined)
})

test('conflicts pair superseded and contradiction lines once', () => {
  const rows = [
    asViewLine(line('a:0', 'Lives in Austin', { supersededBy: 'a:1' })),
    asViewLine(line('a:1', 'Lives in Denver')),
    asViewLine(line('a:2', 'Tea', { contradicts: 'a:3' })),
    asViewLine(line('a:3', 'Coffee', { contradicts: 'a:2' })),
    asViewLine(line('a:4', 'Solo', { contradicts: 'missing' })),
  ]
  const got = conflicts(rows)
  assert.deepEqual(got.map((c) => [c.kind, c.line.id, c.other?.id ?? c.otherId]), [
    ['superseded', 'a:0', 'a:1'],
    ['contradiction', 'a:2', 'a:3'],
    ['contradiction', 'a:4', 'missing'],
  ])
  assert.equal(got[0]!.other?.text, 'Lives in Denver')
  assert.equal(got[2]!.other, undefined)
  assert.deepEqual(visibleConflicts(rows, 'denver').map((c) => c.line.id), ['a:0'])
  assert.deepEqual(visibleConflicts(rows, 'nope'), [])
})

test('summary tree nests by containment and search keeps the path', () => {
  assert.equal(rangeLabel(0, 1), '#0')
  assert.equal(rangeLabel(16, 32), '#16-31')
  const nodes = [
    { lo: 0, hi: 4, text: 'all' },
    { lo: 2, hi: 4, text: 'right' },
    { lo: 0, hi: 2, text: 'left' },
    { lo: 0, hi: 1, text: 'alpha' },
  ]
  const tree = summaryTree(nodes)
  assert.equal(tree.length, 1)
  assert.deepEqual(tree[0]!.children.map((n) => n.text), ['left', 'right'])
  assert.equal(tree[0]!.children[0]!.children[0]!.text, 'alpha')
  const hit = filterSummary(tree, 'alpha')
  assert.equal(hit[0]!.text, 'all')
  assert.equal(hit[0]!.children[0]!.text, 'left')
  assert.equal(hit[0]!.children[0]!.children[0]!.text, 'alpha')
  assert.equal(hit[0]!.children.length, 1)
  assert.deepEqual(filterSummary(tree, 'all')[0]!.children.map((n) => n.text), ['left', 'right'])
  assert.deepEqual(filterSummary(tree, 'zzz'), [])
})

test('a bare memory list has no tree; a wrapped body does', () => {
  const bare = [line('a:0', 'one')]
  assert.equal(memoriesFromBody(bare).length, 1)
  assert.equal(treeFromBody(bare), null)
  const wrapped = { memories: bare, nodes: [] as unknown[] }
  assert.equal(memoriesFromBody(wrapped).length, 1)
  assert.deepEqual(treeFromBody(wrapped), [])
  assert.deepEqual(treeFromBody({ memories: bare, tree: [{ lo: 0, hi: 2, text: 'n' }] }), [{ lo: 0, hi: 2, text: 'n' }])
})

test('parseSummaryNodes reads a flat list, a wrapped tree, and inclusive ranges', () => {
  assert.equal(parseSummaryNodes(null), null)
  assert.equal(parseSummaryNodes({ ok: true }), null)
  assert.deepEqual(parseSummaryNodes([]), [])
  assert.deepEqual(parseSummaryNodes({ nodes: [{ lo: 0, hi: 2, text: 'n' }] }), [{ lo: 0, hi: 2, text: 'n' }])
  assert.deepEqual(parseSummaryNodes({ tree: [{ range: '16-31', summary: 'block', children: [{ lo: 16, hi: 24, text: 'half' }] }] }), [
    { lo: 16, hi: 32, text: 'block' },
    { lo: 16, hi: 24, text: 'half' },
  ])
  assert.deepEqual(parseSummaryNodes([{ lo: 1.5, hi: 2, text: 'bad' }, { lo: 0, hi: 2, text: 'ok' }]), [{ lo: 0, hi: 2, text: 'ok' }])
})

test('after an add the form is empty and Share with every Bot is unticked again', () => {
  assert.deepEqual(afterMemoryAdd(), { text: '', shared: false })
})

test('the edit limit counts bytes like the server, ignoring outer spaces', () => {
  assert.equal(memoryOver('x'.repeat(MEMORY_MAX)), 0)
  assert.equal(memoryOver('  ' + 'x'.repeat(MEMORY_MAX) + ' '), 0)
  assert.equal(memoryOver('x'.repeat(MEMORY_MAX + 5)), 5)
  assert.equal(memoryOver('\u00e9'.repeat(MEMORY_MAX)), MEMORY_MAX) // two bytes each
})
