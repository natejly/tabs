import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stageInit, type StageItem, type StageState } from '../renderer/src/lib/stage'
import { registerTabKind } from '../renderer/src/lib/tabKinds'
import { frontScope, scopeOf } from '../renderer/src/lib/tabScope'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }

const comp = (() => null) as never
const item = (kind: string, ref = 'r'): StageItem => ({ id: `${kind}:${ref}`, kind, ref, title: 't' }) as StageItem
const stage = (it: StageItem | null, shown = true): StageState => ({ ...stageInit, items: it ? [it] : [], current: it?.id ?? null, shown })

registerTabKind({ kind: 'ts-str', scope: 'fam-a', icon: 'file', component: comp })
registerTabKind({ kind: 'ts-fn', scope: (t) => (t.ref === 'yes' ? 'fam-b' : undefined), icon: 'file', component: comp })
registerTabKind({ kind: 'ts-none', icon: 'file', component: comp })

test('scopeOf reads a string scope, a function scope, and answers undefined otherwise', () => {
  assert.equal(scopeOf(item('ts-str')), 'fam-a')
  assert.equal(scopeOf(item('ts-fn', 'yes')), 'fam-b')
  assert.equal(scopeOf(item('ts-fn', 'no')), undefined)
  assert.equal(scopeOf(item('ts-none')), undefined)
  assert.equal(scopeOf(item('never-registered')), undefined)
  assert.equal(scopeOf(undefined), undefined)
})

test('frontScope is the current item scope, and nothing when the Stage is empty or hidden', () => {
  assert.equal(frontScope(stage(item('ts-str'))), 'fam-a')
  assert.equal(frontScope(stage(null)), undefined)
  assert.equal(frontScope(stage(item('ts-str'), false)), undefined)
  assert.equal(frontScope(stage(item('ts-none'))), undefined)
})
