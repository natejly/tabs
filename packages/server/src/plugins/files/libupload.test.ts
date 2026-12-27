import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { png } from '../../uploads/fixtures/make-fixtures.js'

const A = { authorization: 'Bearer tok' }
const up = (app: ReturnType<typeof createApp>, a: string, name: string, bytes: Buffer) => {
  const f = new FormData()
  f.set('agentId', a)
  f.set('file', new File([new Uint8Array(bytes)], name))
  return app.request('/api/files/upload', { method: 'POST', headers: A, body: f })
}
const err = async (r: Response) => ((await r.json()) as { error: string }).error
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(12)])

test('library allow-list: accept by extension and sniffed type, reject fakes, archives and unknown types', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const good: [string, Buffer, string][] = [
      ['x.py', Buffer.from('print(1)\n'), 'txt'], ['x.tsv', Buffer.from('a\tb\n'), 'txt'], ['x.yaml', Buffer.from('a: 1\n'), 'txt'], ['x.sh', Buffer.from('echo hi\n'), 'txt'],
      ['pic.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'other'], ['p.heic', ftyp('heic'), 'other'],
      ['memo.rtf', Buffer.from('{\\rtf1 hi}'), 'other'], ['old.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), 'other'],
      ['a.mp3', Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00\x00\x00'), 'other'], ['a.m4a', ftyp('M4A '), 'other'], ['v.mov', ftyp('qt  '), 'other'], ['v.mp4', ftyp('isom'), 'other'],
      ['s.wav', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]), 'other'], ['v.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]), 'other'],
      ['d.odt', Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(8)]), 'bad'],
    ]
    for (const [name, bytes, kind] of good) {
      const r = await up(app, a, name, bytes)
      if (kind === 'bad') { assert.equal(r.status, 400, name); continue } // a zip magic with no directory is not a real package
      assert.equal(r.status, 200, `${name}: ${r.status}`)
      assert.equal(((await r.json()) as BotFile).kind, kind === 'txt' ? 'txt' : 'other', name)
    }
    // the same names with the wrong bytes
    for (const [name, bytes] of [['x.py', Buffer.from([1, 0, 2, 0])], ['p.svg', png()], ['a.heic', png()], ['m.mp3', Buffer.from('hello world, not audio')], ['m.mp4', png()], ['r.rtf', Buffer.from('plain')], ['n.pages', Buffer.from('nope nope nope')], ['w.wav', Buffer.from('RIFFxxxxAVI LIST')]] as const) {
      const r = await up(app, a, name, bytes)
      assert.equal(r.status, 400, name)
      assert.match(await err(r), /isn't a real|must be plain text/, name)
    }
    // archives and unknown types say why
    for (const n of ['a.zip', 'a.tar', 'a.tgz', 'a.7z']) assert.match(await err(await up(app, a, n, Buffer.from('PK'))), /Archives .* can't be added/)
    for (const n of ['a.exe', 'a.dmg', 'a.app', 'noext']) assert.match(await err(await up(app, a, n, Buffer.from('x'))), /can't be added\. Supported:/)
    // Bot-readable types still go the normal way
    assert.equal((await up(app, a, 'p.png', png())).status, 200)
  } finally { cleanup() }
})

test('library size cap: protocol check rejects over the limit with a clear reason', async () => {
  const { libraryUploadError, LIBRARY_UPLOAD_MAX } = await import('@boathouse/protocol')
  assert.equal(libraryUploadError('big.mp4', LIBRARY_UPLOAD_MAX), undefined)
  assert.match(libraryUploadError('big.mp4', LIBRARY_UPLOAD_MAX + 1)!, /the limit is 1 GB/)
  assert.match(libraryUploadError('a.zip', 1)!, /Archives/)
})

test('SVG is stored as a download: never inline, never with a renderable type, sandboxed', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id, app = createApp(ctx, 'tok')
    const evil = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>')
    const f = (await (await up(app, a, 'evil.svg', evil)).json()) as BotFile
    assert.equal(f.mediaType, 'image/svg+xml')
    const r = await app.request(`/api/files/${f.id}/blob`, { headers: A, redirect: 'manual' })
    const blob = r.status === 302 ? await app.request(r.headers.get('location')!, { headers: A }) : r
    assert.equal(blob.status, 200)
    assert.equal(blob.headers.get('content-type'), 'application/octet-stream')
    assert.match(blob.headers.get('content-disposition')!, /^attachment/)
    assert.equal(blob.headers.get('content-security-policy'), 'sandbox')
    assert.equal(blob.headers.get('x-content-type-options'), 'nosniff')
    // the thumbnail route serves it only as an image under a no-script CSP
    const t = await app.request(`/api/thumb/file/${f.id}`, { headers: A })
    if (t.status === 200) assert.match(t.headers.get('content-security-policy')!, /default-src 'none'.*sandbox/)
  } finally { cleanup() }
})
