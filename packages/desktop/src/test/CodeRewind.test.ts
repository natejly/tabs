import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { pointFor, rewoundRanges, runsOf } from '../renderer/src/plugins/claude-code/tab/rewind'

let seq = 0
const ev = (e: Record<string, unknown>) => ({ seq: ++seq, at: 1000 + seq, ...e }) as unknown as CodeEvent
const turn = (text: string) => [ev({ kind: 'note', text: `Owner: ${text}`, from: 'owner' }), ev({ kind: 'status', state: 'running' }), ev({ kind: 'text', text: `done ${text}` }), ev({ kind: 'result', costUsd: 0.1, turns: 1, durationMs: 5, subtype: 'success' }), ev({ kind: 'status', state: 'idle' })]

test('rewound ranges void the rows after the rewound-to turn, up to the rewind event, and runs split there', () => {
  seq = 0
  const t1 = turn('one'), t2 = turn('two')
  const endOf1 = t1[t1.length - 1]!.seq
  const events = [...t1, ...t2, ev({ kind: 'rewind', to: 1, after: endOf1 }), ...turn('three')]
  const ranges = rewoundRanges(events)
  assert.deepEqual(ranges, [[endOf1, endOf1 + t2.length + 1]])
  const runs = runsOf(events, ranges)
  assert.deepEqual(runs.map((r) => [r.rewound, r.items.length]), [[false, t1.length], [true, t2.length], [false, 1 + turn('x').length]])
  assert.equal(pointFor(4, [{ turn: 1, seq: 5, conversation: true }, { turn: 2, seq: 10, conversation: true }])?.turn, 1)
  assert.equal(pointFor(6, [{ turn: 1, seq: 5, conversation: true }, { turn: 2, seq: 10, conversation: true }])?.turn, 2)
})
