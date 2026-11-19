import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { extract, runWorker } from './extract.js'

// Pool of 2: a third concurrent extract waits for a slot instead of failing.
test('three concurrent extracts all succeed', { timeout: 120_000 }, async () => {
  const bytes = fs.readFileSync(new URL('./fixtures/hello.pdf', import.meta.url))
  const r = await Promise.all([1, 2, 3].map(() => extract('pdf', bytes)))
  for (const x of r) assert.match(x.text, /\S/)
})

// Stop frees the slot: a third read gets in as soon as one of two stuck extractions is aborted, and the aborted worker is gone.
test('aborting a stuck extraction frees its slot at once', { timeout: 30_000 }, async () => {
  const stuck = new URL('./fixtures/stuck.worker.mjs', import.meta.url), quick = new URL('./fixtures/quick.worker.mjs', import.meta.url)
  const a = new AbortController(), b = new AbortController()
  const first = runWorker(stuck, {}, 600_000, a.signal), second = runWorker(stuck, {}, 600_000, b.signal)
  const third = runWorker<number>(quick, {}, 600_000)
  const settled = [first, second].map((p) => p.then(() => 'done', (e: Error) => e.message))
  await new Promise((r) => setTimeout(r, 300))
  let got: number | undefined
  void third.then((v) => (got = v), () => {})
  assert.equal(got, undefined, 'both slots are taken')
  a.abort()
  assert.equal(await third, 1)
  assert.match((await settled[0])!, /stopped/i)
  b.abort()
  assert.match((await settled[1])!, /stopped/i)
  assert.equal(await runWorker<number>(quick, {}), 1, 'no slot leaked')
  await assert.rejects(runWorker(quick, {}, 1000, a.signal), /stopped/i) // already aborted: never starts
})
