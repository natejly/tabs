import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBinaryResolver, type BinDeps } from '../main/sck'

const mk = (o: Partial<BinDeps> = {}) => {
  const files = new Set<string>(['/repo/main.swift'])
  const log: string[] = []
  const d: BinDeps = {
    shipped: () => undefined, out: '/ud/bin/boathouse-sck', src: '/repo/main.swift', exists: (p) => files.has(p), hasSwiftc: async () => true,
    compile: async (src, dest) => { log.push(`compile ${src} -> ${dest}`); await new Promise((r) => setImmediate(r)); files.add(dest) },
    rename: (a, b) => { log.push(`rename ${a} -> ${b}`); files.delete(a); files.add(b) }, mkdir: (p) => void log.push(`mkdir ${p}`), ...o,
  }
  return { r: createBinaryResolver(d), log, files }
}

test('meetings: first use compiles the repo source into userData/bin via a temp name, once for concurrent callers', async () => {
  const { r, log } = mk()
  const [a, b] = await Promise.all([r.resolve(), r.resolve()])
  assert.equal(a, '/ud/bin/boathouse-sck'); assert.equal(b, a)
  assert.deepEqual(log, ['mkdir /ud/bin', 'compile /repo/main.swift -> /ud/bin/boathouse-sck.building', 'rename /ud/bin/boathouse-sck.building -> /ud/bin/boathouse-sck'])
  assert.equal(await r.resolve(), a)
  assert.equal(log.length, 3)
})

test('meetings: a failed compile leaves no binary behind and a later call retries', async () => {
  let fail = true
  const m = mk()
  const r = createBinaryResolver({ shipped: () => undefined, out: '/o/b', src: '/s', exists: (p) => p === '/s' || m.files.has(p), hasSwiftc: async () => true, mkdir: () => {}, rename: (a, b) => void (m.files.delete(a), m.files.add(b)),
    compile: async (_s, dest) => { if (fail) throw new Error('boom'); m.files.add(dest) } })
  await assert.rejects(r.resolve(), /Could not build/)
  assert.equal(m.files.has('/o/b'), false)
  fail = false
  assert.equal(await r.resolve(), '/o/b')
})

test('meetings: available() never compiles; shipped binary wins; missing swiftc is a plain sentence', async () => {
  const { r, log } = mk()
  assert.equal(await r.available(), true)
  assert.deepEqual(log, [])
  const s = mk({ shipped: () => '/res/boathouse-sck' })
  assert.equal(await s.r.resolve(), '/res/boathouse-sck')
  const n = mk({ hasSwiftc: async () => false })
  assert.equal(await n.r.available(), false)
  await assert.rejects(n.r.resolve(), /swiftc was not found/)
})
