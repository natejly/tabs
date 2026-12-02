import type { FileTree } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flushTreeCache, getTree, putTree, resetTreeCache, treeKey } from '../renderer/src/lib/treeCache'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const tree = (n: number): FileTree => ({ folders: ['docs'], files: Array.from({ length: n }, (_, i) => ({ id: `f${i}`, name: `f${i}.md`, size: 1 }) as FileTree['files'][number]) })

test('treeCache: keys keep Bots and crews apart', () => {
  assert.notEqual(treeKey('x'), treeKey('x', 'crew'))
})

test('treeCache: LRU keeps the 12 most recently used trees', () => {
  resetTreeCache(); store.clear()
  for (let i = 0; i < 12; i++) putTree(`a${i}`, tree(1))
  getTree('a0') // touch the oldest
  putTree('a12', tree(1))
  assert.ok(getTree('a0'))
  assert.equal(getTree('a1'), undefined)
})

test('treeCache: persists and hydrates a cold start; live puts win over stored ones', () => {
  resetTreeCache(); store.clear()
  putTree('a', tree(3))
  flushTreeCache()
  resetTreeCache()
  assert.equal(getTree('a')!.files.length, 3)
  resetTreeCache()
  putTree('a', tree(5)) // before hydrate: newer than storage
  assert.equal(getTree('a')!.files.length, 5)
})

test('treeCache: bad storage and oversized payloads degrade to a smaller cache, never throw', () => {
  resetTreeCache(); store.clear(); store.set('boathouse.fileTrees', '{nope')
  assert.equal(getTree('a'), undefined)
  resetTreeCache(); store.clear()
  for (let i = 0; i < 8; i++) putTree(`big${i}`, tree(4000))
  flushTreeCache()
  assert.ok(store.get('boathouse.fileTrees')!.length <= 600_000)
  resetTreeCache()
  assert.equal(getTree('big7') !== undefined, true) // newest survives, oldest dropped first
  assert.equal(getTree('big0'), undefined)
})
