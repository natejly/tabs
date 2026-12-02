const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { navigateWeb, registerWebNav } from '../renderer/src/lib/webTab'

test('the address bar loads an address into the page that registered, and only while it is mounted', () => {
  const got: string[] = []
  const off = registerWebNav('web:a', (u) => got.push(u))
  assert.equal(navigateWeb('web:a', 'https://x.test/'), true)
  assert.equal(navigateWeb('web:b', 'https://y.test/'), false) // no such page: the box opens a new one instead
  off()
  assert.equal(navigateWeb('web:a', 'https://z.test/'), false)
  assert.deepEqual(got, ['https://x.test/'])
})
