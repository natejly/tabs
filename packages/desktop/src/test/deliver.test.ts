import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDelivered, safeName } from '../main/deliver'

function io(pick: string | undefined = '/Users/o/Downloads/r.pdf') {
  const log = { writes: [] as [string, number][], fetched: [] as [string, string][], revealed: [] as string[], picked: [] as string[] }
  const files = new Set<string>()
  return {
    log, files,
    io: {
      pickSavePath: async (n: string) => (log.picked.push(n), pick),
      fetch: async (f: string, from: string) => { log.fetched.push([f, from]); files.add(f) },
      write: async (f: string, d: Buffer) => { log.writes.push([f, d.length]); files.add(f) },
      exists: (f: string) => files.has(f),
      reveal: (f: string) => { log.revealed.push(f) },
      scratchDir: () => '/app/Delivered',
    },
  }
}
const buf = (n: number) => new Uint8Array(n).buffer

test('safeName strips paths, control characters and leading dots', () => {
  assert.equal(safeName('../../etc/passwd'), 'passwd')
  assert.equal(safeName('a\u0000b\nc.pdf'), 'abc.pdf')
  assert.equal(safeName('..hidden'), 'hidden')
  assert.equal(safeName(undefined), 'file')
})
test('save: the path comes from the dialog only; cancel writes nothing; oversize is refused', async () => {
  const a = io()
  const d = createDelivered(a.io)
  assert.equal(await d.save('k1', '../x/report.pdf', buf(5)), true)
  assert.deepEqual(a.log.picked, ['report.pdf'])
  assert.deepEqual(a.log.writes, [['/Users/o/Downloads/r.pdf', 5]])
  const c = io('')
  assert.equal(await createDelivered(c.io).save('k', 'a.pdf', buf(1)), false)
  assert.equal(c.log.writes.length, 0)
  await assert.rejects(d.save('k', 'a', 'not bytes'), /No file data/)
  await assert.rejects(d.save('k', 'a', buf(111 * 1_048_576)), /too large/)
})
test('reveal: shows the saved copy; otherwise needs data and writes under the app scratch folder only', async () => {
  const a = io()
  const d = createDelivered(a.io)
  assert.equal(await d.reveal('k2', 'x.pdf'), false)
  assert.equal(await d.reveal('../../k2', '../../evil.sh', buf(3)), true)
  assert.deepEqual(a.log.writes, [['/app/Delivered/k2/evil.sh', 3]])
  assert.deepEqual(a.log.revealed, ['/app/Delivered/k2/evil.sh'])
  await d.save('k3', 'r.pdf', buf(2))
  assert.equal(await d.reveal('k3', 'r.pdf'), true)
  assert.equal(a.log.revealed.at(-1), '/Users/o/Downloads/r.pdf')
})
test('a stored file is handed over as its address and streamed; only an address on the app server counts', async () => {
  const a = io()
  const d = createDelivered(a.io)
  assert.equal(await d.save('k', 'big.mov', { path: '/api/files/1/blob' }), true)
  assert.equal(await d.reveal('k9', 'big.mov', { path: '/api/files/2/blob' }), true)
  assert.equal(await d.stage('k8', 'big.mov', { path: '/api/files/3/blob?x=1' }), true)
  assert.deepEqual(a.log.fetched, [['/Users/o/Downloads/r.pdf', '/api/files/1/blob'], ['/app/Delivered/k9/big.mov', '/api/files/2/blob'], ['/app/Delivered/k8/big.mov', '/api/files/3/blob?x=1']])
  assert.equal(a.log.writes.length, 0)
  const asked = a.log.picked.length
  for (const path of ['https://elsewhere.example/api/x', '//elsewhere.example/api/x', '/etc/passwd', '/api/../secret', '/api\\x', '']) await assert.rejects(d.save('k', 'a', { path }), /No file data/)
  assert.equal(a.log.picked.length, asked, 'refused before the owner is asked where to save')
})
