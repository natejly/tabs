import assert from 'node:assert/strict'
import { test } from 'node:test'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }

const { stageDispatch } = await import('../renderer/src/lib/stage')
const { registerTabKind } = await import('../renderer/src/lib/tabKinds')
const issues = await import('../renderer/src/plugins/issues/palette')
const pulls = await import('../renderer/src/plugins/pulls/palette')

const comp = (() => null) as never
for (const kind of ['pulls', 'issues', 'code']) registerTabKind({ kind, scope: 'coding', icon: 'file', component: comp })
for (const kind of ['terminal', 'web', 'chat']) registerTabKind({ kind, icon: 'file', component: comp })

const front = (kind: string) => { stageDispatch({ t: 'open', item: { kind, ref: kind, botId: 'b', title: kind } as never }); stageDispatch({ t: 'show' }) }
const ids = () => [...pulls.paletteActions(), ...issues.paletteActions()].map((a) => a.id)

test('GP-5: the PR and Issues palette rows appear only while a coding page is in front', () => {
  for (const kind of ['pulls', 'issues', 'code']) { front(kind); assert.deepEqual(ids(), ['pulls-open', 'issues-open'], kind) }
  for (const kind of ['terminal', 'web', 'chat']) { front(kind); assert.deepEqual(ids(), [], kind) }
})
