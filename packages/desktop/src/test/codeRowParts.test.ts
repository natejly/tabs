import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { buildTimeline, type Item, type Work } from '../renderer/src/plugins/claude-code/tab/timeline'

let n = 0
const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...e }) as unknown as CodeEvent
const use = (id: string, name: string, input: unknown) => ev({ kind: 'tool_use', id, name, input })
const res = (id: string) => ev({ kind: 'tool_result', toolUseId: id, tail: '', isError: false })
const works = (it: Item): Work[] => (it.kind === 'group' ? it.works : it.kind === 'work' ? [it.w] : [])

test('row parts: verb and target apart, a command shows its description, a sliced Read shows its lines', () => {
  n = 0
  const t = buildTimeline([use('a', 'Bash', { command: 'pnpm test --filter x\nsecond line', description: 'Run the unit tests' }), res('a'), use('b', 'Read', { file_path: '/r/src/x.ts', offset: 10, limit: 50 }), res('b'), use('c', 'Bash', { command: 'ls -la\nmore' }), res('c')])
  const [a, b, c] = works(t[0]!)
  assert.equal(a!.verb, 'Ran'); assert.equal(a!.target, 'Run the unit tests'); assert.equal(a!.label, 'Ran pnpm test --filter x second line')
  assert.equal(b!.verb, 'Read'); assert.equal(b!.target, 'x.ts'); assert.equal(b!.range, 'lines 10–59')
  assert.equal(c!.target, 'ls -la more')
  n = 0
  assert.equal(works(buildTimeline([use('d', 'Read', { file_path: 'a' }), res('d')])[0]!)[0]!.range, undefined)
})
