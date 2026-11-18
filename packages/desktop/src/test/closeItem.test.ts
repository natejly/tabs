import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeItem } from '../renderer/src/lib/closeItem'
import { stageGet, stageReset, stageDispatch } from '../renderer/src/lib/stage'
import { registerTabKind } from '../renderer/src/lib/tabKinds'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }

test('closing a tab twice at once (rapid ⌘W while its confirm is open) asks and closes once', async () => {
  let asked = 0, closed = 0
  let answer: (ok: boolean) => void = () => {}
  registerTabKind({ kind: 'dummy', icon: 'globe', component: (() => null) as never, canClose: () => (asked++, new Promise<boolean>((r) => { answer = r })), onClose: () => void closed++ })
  stageReset()
  stageDispatch({ t: 'open', item: { kind: 'dummy', ref: 'r', botId: 'a', title: 'T' } })
  const id = stageGet().items[0]!.id
  const env = { agents: [], toast: () => {} }
  const a = closeItem(id, env), b = closeItem(id, env)
  answer(true)
  await Promise.all([a, b])
  assert.equal(asked, 1)
  assert.equal(closed, 1)
  assert.equal(stageGet().items.length, 0)
  // declined: the guard is released, so a later close asks again
  stageDispatch({ t: 'open', item: { kind: 'dummy', ref: 'r', botId: 'a', title: 'T' } })
  const c = closeItem(id, env)
  answer(false)
  await c
  assert.equal(stageGet().items.length, 1)
  const d = closeItem(id, env)
  assert.equal(asked, 3)
  answer(true)
  await d
})
