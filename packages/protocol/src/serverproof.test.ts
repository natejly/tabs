import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId } from './dataroot.js'
import { healthProof, whoAnswers } from './serverproof.js'

test('only the server of this data folder is ours; everything else is told apart, and is asked without a token', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proof-')), token = 't'.repeat(64)
  let answer: RequestListener = (_q, s) => s.end()
  const asked: string[] = []
  const web = createServer((q, s) => { asked.push(JSON.stringify(q.headers)); answer(q, s) })
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const port = (web.address() as AddressInfo).port, url = `http://127.0.0.1:${port}`
  const nonce = (u?: string) => new URL(u!, url).searchParams.get('proof')!
  const says = (body: (nonce: string) => object): RequestListener => (q, s) => s.end(JSON.stringify(body(nonce(q.url))))
  const id = dataRootId(root), who = () => whoAnswers(url, root, { timeoutMs: 400 })
  try {
    const good = says((n) => ({ ok: true, dataRootId: id, proof: healthProof(token, port, n) }))
    answer = good
    assert.equal(await who(), 'unproved', 'no cli.json: nothing to check it with')
    writeFileSync(join(root, 'cli.json'), JSON.stringify({ token }))
    assert.equal(await who(), 'ours')
    answer = says(() => ({ ok: true, dataRootId: id }))
    assert.equal(await who(), 'older')
    for (const proof of [healthProof('x'.repeat(64), port, 'n'), 7, 'é'.repeat(64)]) {
      answer = says(() => ({ ok: true, dataRootId: id, proof }))
      assert.equal(await who(), 'unproved')
    }
    answer = says((n) => ({ ok: true, dataRootId: id, proof: healthProof(token, port + 1, n) }))
    assert.equal(await who(), 'unproved', 'an answer made for another port')
    answer = says((n) => ({ ok: true, dataRootId: dataRootId('/elsewhere'), proof: healthProof(token, port, n) }))
    assert.equal(await who(), 'other-folder')
    answer = says(() => ({ ok: true }))
    assert.equal(await who(), 'bare')
    for (const a of [
      (_q, s) => s.setHeader('content-type', 'text/html').end('<!doctype html><title>My site</title>'),
      (_q, s) => s.writeHead(404).end('Not found'),
      (_q, s) => s.writeHead(302, { location: 'https://example.com/' }).end(),
      (_q, s) => s.end('null'),
      (q, s) => { s.statusCode = 500; good(q, s) },
    ] as RequestListener[]) { answer = a; assert.equal(await who(), 'stranger') }
    answer = () => {} // takes the question and never answers
    assert.equal(await who(), 'nobody')
    assert.ok(asked.length > 8 && !asked.some((h) => /authorization|cookie/i.test(h) || h.includes(token)))
  } finally {
    web.closeAllConnections()
    await new Promise((r) => web.close(r))
    rmSync(root, { recursive: true, force: true })
  }
  assert.equal(await who(), 'nobody', 'nothing listens')
})
