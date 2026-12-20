import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { freshSeqs } from '../renderer/src/plugins/claude-code/tab/fresh'
import { streamBlocks } from '../renderer/src/plugins/claude-code/tab/streamBlocks'
import { buildTimeline, callCount, changesOf, type Item, type Work } from '../renderer/src/plugins/claude-code/tab/timeline'

let n = 0
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...e }) as unknown as CodeEvent
const use = (id: string, name: string, input: unknown, x: Record<string, unknown> = {}) => ev({ kind: 'tool_use', id, name, input, ...x })
const res = (id: string, tail = '', isError = false) => ev({ kind: 'tool_result', toolUseId: id, tail, isError })
const text = (t: string) => ev({ kind: 'text', text: t })
const owner = (t: string) => ev({ kind: 'note', text: `Owner: ${t}`, from: 'owner' })
const done = (durationMs = 22_000) => ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs, subtype: 'success' })

test('streamBlocks: settled blocks split at blank lines; the open block stays the tail', () => {
  assert.deepEqual(streamBlocks('Hello'), { done: [], tail: 'Hello' })
  assert.deepEqual(streamBlocks('One\n\nTwo'), { done: ['One'], tail: 'Two' })
  assert.deepEqual(streamBlocks('One\n\n\nTwo\n\nThr'), { done: ['One', 'Two'], tail: 'Thr' })
  // A trailing blank line closes nothing yet: the next token may indent (a list continuation).
  assert.deepEqual(streamBlocks('One\n\n'), { done: [], tail: 'One\n\n' })
})

test('streamBlocks: never splits inside a fence or before an indented continuation', () => {
  const fenced = 'Intro\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\nAfter'
  assert.deepEqual(streamBlocks(fenced), { done: ['Intro', '```ts\nconst a = 1\n\nconst b = 2\n```'], tail: 'After' })
  const open = 'Intro\n\n```\nx\n\ny'
  assert.deepEqual(streamBlocks(open), { done: ['Intro'], tail: '```\nx\n\ny' }, 'an unclosed fence is all tail')
  const list = '- item\n\n  more of the item\n\nNext'
  assert.deepEqual(streamBlocks(list), { done: ['- item\n\n  more of the item'], tail: 'Next' })
  assert.deepEqual(streamBlocks('~~~\na\n\nb\n~~~\n\nz'), { done: ['~~~\na\n\nb\n~~~'], tail: 'z' }, 'tilde fences too')
})

test('streamBlocks: a settled block never changes as the text grows (the memo key holds)', () => {
  const full = 'Para one.\n\n- a\n- b\n\n```js\nx()\n\ny()\n```\n\nLast words here.'
  let prev: string[] = []
  for (let i = 1; i <= full.length; i++) {
    const { done, tail } = streamBlocks(full.slice(0, i))
    assert.deepEqual(done.slice(0, prev.length), prev, `block changed at ${i}`)
    assert.equal([...done, tail].join('\n\n').replace(/\n{3,}/g, '\n\n'), full.slice(0, i).replace(/\n{3,}/g, '\n\n'), `text lost at ${i}`)
    prev = done
  }
})

const works = (items: Item[]): Work[] => items.flatMap((x) => (x.kind === 'group' || x.kind === 'live' ? x.works : x.kind === 'work' ? [x.w] : x.kind === 'fold' ? works(x.items) : []))

test('changesOf: per-file totals in first-touched order; failed edits and other tools do not count', () => {
  n = 0
  const t = buildTimeline([
    use('1', 'Edit', { file_path: '/r/a.ts', old_string: 'x', new_string: 'y\nz' }), res('1'),
    use('2', 'Write', { file_path: '/r/b.ts', content: 'a\nb\nc' }), res('2'),
    use('3', 'Edit', { file_path: '/r/a.ts', old_string: 'q', new_string: 'r' }), res('3'),
    use('4', 'Edit', { file_path: '/r/c.ts', old_string: 'q', new_string: 'r' }), res('4', 'no match', true),
    use('5', 'Bash', { command: 'ls' }), res('5'),
  ])
  const c = changesOf(works(t))!
  assert.deepEqual(c.files.map((f) => [f.file, f.add, f.del, f.edits]), [['/r/a.ts', 3, 2, 2], ['/r/b.ts', 3, 0, 1]])
  assert.deepEqual([c.add, c.del], [6, 2])
  assert.equal(c.files[0]!.diff.filter((l) => l.kind === 'hunk').length, 1, 'two edits of one file are joined by a hunk mark')
  assert.equal(changesOf(works(t).filter((w) => w.tone !== 'edit')), undefined)
  assert.equal(callCount(works(t)), 5)
})

test('group rows carry the run\'s +/- when it edited; a run with no edits carries none', () => {
  n = 0
  const t = buildTimeline([use('1', 'Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }), res('1'), use('2', 'Read', { file_path: 'b.ts' }), res('2'), text('mid'), use('3', 'Read', { file_path: 'a' }), res('3'), use('4', 'Read', { file_path: 'b' }), res('4')])
  const [g1, , g2] = t as Extract<Item, { kind: 'group' }>[]
  assert.deepEqual([g1!.add, g1!.del], [1, 1])
  assert.equal(g2!.add, undefined)
})

test('a settled turn: the fold counts its calls and a Changes card sits between the last words and the turn end', () => {
  n = 0
  const t = buildTimeline([owner('go'), use('1', 'Read', { file_path: 'a.ts' }), res('1'), use('2', 'Edit', { file_path: '/r/a.ts', old_string: 'x', new_string: 'y' }), res('2'), text('Done.'), done()])
  assert.deepEqual(t.map((x) => x.kind), ['row', 'fold', 'row', 'changes', 'row'])
  const fold = t[1] as Extract<Item, { kind: 'fold' }>
  assert.equal(fold.calls, 2)
  const ch = t[3] as Extract<Item, { kind: 'changes' }>
  assert.deepEqual([ch.c.files.length, ch.c.add, ch.c.del], [1, 1, 1])
  assert.notEqual(ch.seq, t[1]!.seq)
  // No edits: no card.
  n = 0
  const quiet = buildTimeline([use('1', 'Read', { file_path: 'a.ts' }), res('1'), text('Read it.'), done()])
  assert.ok(!quiet.some((x) => x.kind === 'changes'))
})

test('a live turn: no Changes card yet, and the live row clocks from the message that started the turn', () => {
  n = 0
  const evs = [owner('go'), use('1', 'Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }), res('1'), use('2', 'Bash', { command: 'pnpm test' })]
  const t = buildTimeline(evs, { live: true })
  assert.ok(!t.some((x) => x.kind === 'changes'))
  const live = t.find((x) => x.kind === 'live') as Extract<Item, { kind: 'live' }>
  assert.equal(live.since, evs[0]!.at)
  // A message still held in the queue is not where the turn began.
  n = 0
  const held = [ev({ kind: 'note', text: 'Owner (queued): later', from: 'owner' }), use('1', 'Bash', { command: 'ls' })]
  const t2 = buildTimeline(held, { live: true })
  const live2 = t2.find((x) => x.kind === 'live') as Extract<Item, { kind: 'live' }>
  assert.equal(live2.since, held[1]!.at)
})

test('freshSeqs: nothing rises on the first draw; later arrivals do; paged-in older rows and in-place swaps never do', () => {
  const it = (seq: number, kind = 'work', row?: string) => ({ seq, kind, ...(row ? { row: { kind: row } } : {}) })
  const first = freshSeqs(null, [it(1), it(2), it(5)])
  assert.deepEqual(first, { top: 5, fresh: [] })
  const next = freshSeqs(first.top, [it(1), it(2), it(5), it(6, 'group'), it(7, 'changes'), it(8, 'row', 'turn')])
  assert.deepEqual(next, { top: 8, fresh: [6, 7, 8] })
  // "Show earlier" adds seqs below the top: they just appear.
  assert.deepEqual(freshSeqs(8, [it(0), it(1), it(8)]).fresh, [])
  // Text replaces its streamed partial and an owner bubble its outbox copy: no rise. The approval row's sentinel seq never moves the top.
  const swap = freshSeqs(8, [it(9, 'row', 'text'), it(10, 'row', 'owner'), it(11, 'fold'), it(Number.MAX_SAFE_INTEGER, 'approval'), it(12, 'live')])
  assert.deepEqual(swap, { top: 12, fresh: [12] })
  // An empty first draw keeps waiting for the real first draw (history that loads late must not all rise).
  assert.deepEqual(freshSeqs(null, []), { top: null, fresh: [] })
})
