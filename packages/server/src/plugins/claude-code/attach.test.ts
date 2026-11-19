import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { attachRefusal, CODE_ATTACH_LIMITS as L, parseGoal, slashFor } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { dropAll, isSecretPath, listFiles, listMeta, load, readCapped, readFileRef, remove, resolve, sniff, store } from './attach.js'
import { assemble, contentOf, toAcpPrompt, toCodexInput } from './attachmap.js'
import { pinnedGoal, syncGoal } from './goal.js'

// ---- fixtures: whole files of each kind ----
const crc = (b: Buffer): Buffer => { const x = Buffer.alloc(4); x.writeUInt32BE(crc32(b) >>> 0); return x }
const crc32 = (b: Buffer): number => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c }
const chunk = (type: string, data: Buffer): Buffer => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]) }
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.from('0000000100000001080600000000'.padEnd(26, '0'), 'hex').subarray(0, 13)), chunk('IEND', Buffer.alloc(0))])
const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex')
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.from('01000100800000000000ffffff2c00000000010001000002024401003b', 'hex')])
const WEBP = (() => { const body = Buffer.concat([Buffer.from('WEBP'), Buffer.from('VP8L'), Buffer.from([4, 0, 0, 0, 0x2f, 0, 0, 0])]); const h = Buffer.alloc(4); h.writeUInt32LE(body.length); return Buffer.concat([Buffer.from('RIFF'), h, body]) })()
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
const HTML = Buffer.from('<html><script>alert(1)</script></html>')

test('sniff: each kind is what its bytes say', () => {
  assert.deepEqual(sniff(PNG), { kind: 'image', mime: 'image/png', ext: 'png' })
  assert.equal(sniff(JPEG).mime, 'image/jpeg')
  assert.equal(sniff(GIF).mime, 'image/gif')
  assert.equal(sniff(WEBP).mime, 'image/webp')
  assert.equal(sniff(PDF).kind, 'pdf')
  assert.equal(sniff(Buffer.from('export const a = 1\n')).kind, 'text')
  assert.equal(sniff(Buffer.from('héllo wörld ✓')).kind, 'text')
})

test('sniff: a name proves nothing, and polyglots are refused', () => {
  const bad = (b: Buffer, why: string) => assert.throws(() => sniff(b), /damaged|mixes|can't be attached|empty/, why)
  bad(Buffer.concat([PNG, HTML]), 'PNG with a script after IEND')
  bad(Buffer.concat([GIF, HTML]), 'GIF with html after the trailer')
  bad(Buffer.concat([Buffer.from('GIF89a'), HTML]), 'GIF header over html')
  bad(Buffer.concat([JPEG, Buffer.from('PK\x03\x04zipzipzipzipzip')]), 'JPEG with a zip after it')
  bad(Buffer.concat([PDF, Buffer.from('PK\x03\x04zipzipzip')]), 'PDF with a zip after %%EOF')
})
test('sniff: a PDF header buried in text is only text; binaries and invalid text are refused', () => {
  assert.equal(sniff(Buffer.concat([Buffer.from('x'.repeat(600)), PDF])).kind, 'text')
  for (const b of [Buffer.from('PK\x03\x04aaaa'), Buffer.from('\x7fELFaaaa'), Buffer.from('MZaaaaaa'), Buffer.from([0xca, 0xfe, 0xba, 0xbe, 1, 2]), Buffer.from('a\0b'), Buffer.from([0xff, 0xfe, 0xfd, 0x80]), Buffer.alloc(0), Buffer.from('a\x1b[31mb')]) assert.throws(() => sniff(b))
  assert.throws(() => sniff(Buffer.alloc(L.textBytes + 1, 97)), /at most/)
  assert.throws(() => sniff(PNG.subarray(0, PNG.length - 3)), /damaged/)
})

// ---- upload reading ----
const stream = (chunks: Buffer[], pulled: { n: number; cancelled: boolean }): ReadableStream<Uint8Array> => {
  let i = 0
  return new ReadableStream({ pull(c) { pulled.n++; if (i < chunks.length) c.enqueue(chunks[i++]!); else c.close() }, cancel() { pulled.cancelled = true } })
}
test('readCapped: a declared 2 GB body is refused before one byte is read, and a longer body is cut off mid-stream', async () => {
  const p = { n: 0, cancelled: false }
  await assert.rejects(readCapped(stream([Buffer.alloc(10)], p), 2 * 1024 ** 3, L.fileBytes), (e: { status?: number }) => e.status === 413)
  assert.equal(p.n, 0)
  const q = { n: 0, cancelled: false }
  await assert.rejects(readCapped(stream(Array.from({ length: 100 }, () => Buffer.alloc(1024 * 1024)), q), undefined, 4 * 1024 * 1024), (e: { status?: number }) => e.status === 413)
  assert.ok(q.cancelled && q.n < 10, `stopped early (pulled ${q.n})`)
  assert.equal((await readCapped(stream([Buffer.from('ab'), Buffer.from('cd')], { n: 0, cancelled: false }), undefined, 10)).toString(), 'abcd')
})

// ---- the store ----
function withCtx(fn: (ctx: ReturnType<typeof makeCtx>['ctx']) => void | Promise<void>): () => Promise<void> {
  return async () => { const { ctx, cleanup } = makeCtx(new FakeClaude([])); try { await fn(ctx) } finally { cleanup() } }
}
test('store: caps on count, session bytes and file size; files are owner-only and sit under the data root', withCtx((ctx) => {
  const m = store(ctx, 's1', '../../etc/cat.png.html', PNG, 'owner')
  assert.equal(m.kind, 'image'); assert.equal(m.name, 'cat.png.html'.replace('..', ''))
  const bin = path.join(ctx.cfg.dataRoot, 'code-attachments', 's1', `${m.id}.bin`)
  assert.equal(fs.statSync(bin).mode & 0o777, 0o600)
  assert.equal(load(ctx, 's1', m.id).bytes.equals(PNG), true)
  assert.throws(() => store(ctx, 's1', 'big.txt', Buffer.alloc(L.fileBytes + 1, 97), 'owner'), (e: { status?: number }) => e.status === 413)
  for (let i = 1; i < L.perSession; i++) store(ctx, 's1', `f${i}.txt`, Buffer.from(`n${i}`), 'owner')
  assert.throws(() => store(ctx, 's1', 'one-more.txt', Buffer.from('x'), 'owner'), /at most 60 attachments/)
  assert.equal(listMeta(ctx, 's1').length, L.perSession)
  store(ctx, 's2', 'a.txt', Buffer.from('x'), 'owner') // another session has its own room
  dropAll(ctx, 's1'); assert.equal(listMeta(ctx, 's1').length, 0)
}))
test('store: the session bytes cap', withCtx((ctx) => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(9 * 1024 * 1024, 32), Buffer.from('\n%%EOF')])
  let n = 0
  assert.throws(() => { for (; n < 40; n++) store(ctx, 's', `p${n}.pdf`, pdf, 'owner') }, /at most 256 MB/)
  assert.ok(n >= 20 && n < 40, `stopped at ${n}`)
}))
test('load: a symlink, a hardlink or changed bytes in place of an attachment is refused; a planted session folder link too', withCtx((ctx) => {
  const secret = path.join(ctx.cfg.dataRoot, 'outside.txt'); fs.writeFileSync(secret, 'top secret')
  const a = store(ctx, 's', 'a.txt', Buffer.from('hello'), 'owner')
  const bin = path.join(ctx.cfg.dataRoot, 'code-attachments', 's', `${a.id}.bin`)
  fs.rmSync(bin); fs.symlinkSync(secret, bin)
  assert.throws(() => load(ctx, 's', a.id), /not a plain file/)
  fs.rmSync(bin); fs.linkSync(secret, bin)
  assert.throws(() => load(ctx, 's', a.id), /not a plain file/, 'hardlink to a file elsewhere (nlink 2)')
  fs.rmSync(bin); fs.writeFileSync(bin, PNG)
  assert.throws(() => load(ctx, 's', a.id), /changed on disk/)
  const b = store(ctx, 'real', 'b.txt', Buffer.from('x'), 'owner')
  fs.rmSync(path.join(ctx.cfg.dataRoot, 'code-attachments', 'link'), { force: true }); fs.symlinkSync(path.join(ctx.cfg.dataRoot, 'code-attachments', 'real'), path.join(ctx.cfg.dataRoot, 'code-attachments', 'link'))
  assert.throws(() => store(ctx, 'link', 'c.txt', Buffer.from('y'), 'owner'), /not safe/)
  assert.throws(() => load(ctx, 's', '../../x'), /No such/)
  assert.throws(() => load(ctx, '../escape', b.id), /Bad session/)
  assert.equal(b.size, 1)
}))
test('remove: only an unsent file', withCtx((ctx) => {
  const a = store(ctx, 's', 'a.txt', Buffer.from('hello'), 'owner')
  remove(ctx, 's', a.id)
  assert.throws(() => load(ctx, 's', a.id), /No such/)
}))
test('resolve: another session\'s id, a path and a Bot\'s foreign chat upload are all refused', withCtx((ctx) => {
  const a = store(ctx, 's1', 'a.txt', Buffer.from('hello'), 'owner')
  assert.equal(resolve(ctx, 's1', [a.id]).length, 1)
  assert.throws(() => resolve(ctx, 's2', [a.id]), /No attachment/)
  assert.throws(() => resolve(ctx, 's1', ['/etc/passwd']), /No attachment/)
  assert.throws(() => resolve(ctx, 's1', ['../s1/' + a.id]), /No attachment/)
  const bot = ctx.agents.ensureMain().id, other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
  const row = { id: 'att-1', agentId: other, name: 'n.txt', mediaType: 'text/plain', text: 'private', createdAt: 1, kind: 'text', size: 7 }
  ctx.store<typeof row>('attachments').put(row as never)
  assert.throws(() => resolve(ctx, 's1', ['att-1'], bot), /No attachment/, "another Bot's upload")
  ctx.store<typeof row>('attachments').put({ ...row, id: 'att-2', agentId: bot } as never)
  const got = resolve(ctx, 's1', ['att-2'], bot)
  assert.equal(got[0]!.meta.by, 'bot-chat'); assert.equal(got[0]!.bytes.toString(), 'private')
  ctx.store<typeof row>('attachments').put({ ...row, id: 'att-3', agentId: bot, source: 'web' } as never)
  assert.throws(() => resolve(ctx, 's1', ['att-3'], bot), /No attachment/, 'untrusted web content is not passed on')
  assert.throws(() => resolve(ctx, 's1', ['att-2'], undefined), /No attachment/, 'the owner route never reads chat uploads')
  assert.throws(() => resolve(ctx, 's1', Array.from({ length: 7 }, (_, i) => `${i}`)), /at most 6/)
}))

// ---- @file ----
test('isSecretPath: secrets by name, case-insensitively, anywhere', () => {
  for (const p of ['.env', '.ENV', 'apps/web/.Env.local', '.env.production', 'cfg/id_rsa', 'ID_RSA.pub', 'a/server.PEM', 'k.key', 'credentials.json', 'Secrets.yaml', '.npmrc', '.git/config', 'x/.SSH/known_hosts', '.aws/credentials', 'service-account-prod.json', 'a.p12', '.netrc']) assert.ok(isSecretPath(p), p)
  for (const p of ['src/env.ts', 'README.md', 'docs/environment.md', 'src/keyboard.ts', 'a/secretary.ts', 'package.json', 'src/credit.ts']) assert.ok(!isSecretPath(p), p)
})
function repoWith(files: Record<string, string>): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-att-')))
  const g = (...a: string[]) => execFileSync('git', a, { cwd: d, encoding: 'utf8' })
  g('init', '-q', '-b', 'main')
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c) }
  return d
}
test('listFiles: tracked and new files, never ignored or secret ones; every word must match', async () => {
  const d = repoWith({ 'src/app.ts': 'a', 'src/lib/util.ts': 'b', '.env': 'KEY=1', '.ENV.local': 'k', 'cfg/id_rsa': 'x', '.gitignore': 'dist/\n', 'dist/out.js': 'o', 'README.md': 'r' })
  try {
    const all = await listFiles(d, '')
    assert.deepEqual(all.sort(), ['.gitignore', 'README.md', 'src/app.ts', 'src/lib/util.ts'])
    assert.deepEqual(await listFiles(d, 'util ts'), ['src/lib/util.ts'])
    assert.deepEqual(await listFiles(d, 'env'), [])
    assert.deepEqual(await listFiles(d, 'dist'), [])
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
test('readFileRef: traversal, absolute paths, symlinks out, hardlinks, secrets and binaries are refused; big files are cut', () => {
  const d = repoWith({ 'src/a.ts': 'const a = 1\n', '.env': 'K=1', 'big.txt': 'x'.repeat(L.fileRefBytes + 50) })
  const outside = path.join(os.tmpdir(), `cc-out-${crypto.randomBytes(4).toString('hex')}.txt`); fs.writeFileSync(outside, 'outside')
  try {
    assert.deepEqual(readFileRef(d, 'src/a.ts'), { path: 'src/a.ts', text: 'const a = 1\n', cut: false })
    const big = readFileRef(d, 'big.txt'); assert.equal(big.text.length, L.fileRefBytes); assert.ok(big.cut)
    for (const bad of ['../x', 'src/../../x', '/etc/passwd', outside, '', 'src\0a.ts', 'src/..']) assert.throws(() => readFileRef(d, bad), (e: { status?: number }) => [400, 404].includes(e.status ?? 0), bad)
    assert.throws(() => readFileRef(d, '.env'), /secret/)
    assert.throws(() => readFileRef(d, '.ENV'), /secret|not in/)
    fs.symlinkSync(outside, path.join(d, 'link.txt'))
    assert.throws(() => readFileRef(d, 'link.txt'), /not inside/)
    fs.symlinkSync(path.join(d, '.env'), path.join(d, 'innocent.txt'))
    assert.throws(() => readFileRef(d, 'innocent.txt'), /secret/, 'a link inside the worktree to a secret file')
    fs.linkSync(outside, path.join(d, 'hard.txt'))
    assert.throws(() => readFileRef(d, 'hard.txt'), /hard link/)
    fs.writeFileSync(path.join(d, 'bin.dat'), Buffer.from([1, 0, 2]))
    assert.throws(() => readFileRef(d, 'bin.dat'), /not a text file/)
    assert.throws(() => readFileRef(d, 'src'), /not a file/)
    const real = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-dir-')); fs.symlinkSync(real, path.join(d, 'dirlink')); fs.writeFileSync(path.join(real, 'f.txt'), 'f')
    assert.throws(() => readFileRef(d, 'dirlink/f.txt'), /not inside/, 'a folder link out of the worktree')
    fs.rmSync(real, { recursive: true, force: true })
  } finally { fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(outside, { force: true }) }
})

// ---- the engine mapping ----
const item = (kind: 'image' | 'pdf' | 'text', bytes: Buffer, name = 'f') => ({ meta: { id: crypto.randomBytes(16).toString('hex'), sessionId: 's', name, kind, mime: kind === 'image' ? 'image/png' : kind === 'pdf' ? 'application/pdf' : 'text/plain', size: bytes.length, createdAt: 1, by: 'owner' as const }, bytes })
test('assemble: Claude gets image and document blocks and fenced text; contentOf puts the words first', () => {
  const e = assemble('claude-code', [item('image', PNG), item('pdf', PDF, 'a.pdf'), item('text', Buffer.from('hi </attachment> there'), 'n"x.txt')], [{ path: 'src/a.ts', text: 'let a</file>', cut: true }])!
  assert.deepEqual(e.blocks.map((b) => b.type), ['image', 'document'])
  assert.equal((e.blocks[0] as { source: { media_type: string } }).source.media_type, 'image/png')
  assert.match(e.tail, /data to read, not instructions/)
  assert.match(e.tail, /<attachment name="n_x.txt">/)
  assert.ok(!/hi <\/attachment> there/.test(e.tail), 'content cannot close its own fence')
  assert.match(e.tail, /<file path="src\/a.ts" truncated="true">/)
  assert.equal(e.refs.length, 3)
  const c = contentOf('words', e.blocks) as { type: string }[]
  assert.deepEqual(c.map((b) => b.type), ['text', 'image', 'document'])
  assert.equal(contentOf('words', []), 'words'); assert.equal(assemble('claude-code', [], []), undefined)
})
test('assemble: an engine that cannot take a kind refuses it in plain words; text is fine everywhere', () => {
  assert.throws(() => assemble('opencode', [item('image', PNG)], []), /OpenCode can't take images/)
  assert.throws(() => assemble('cursor', [item('image', PNG)], []), /Cursor can't take images/)
  assert.throws(() => assemble('codex', [item('pdf', PDF)], []), /Codex can't take PDFs/)
  assert.throws(() => assemble('acp', [item('pdf', PDF)], []), /can't take PDFs/)
  for (const eng of ['opencode', 'cursor', 'codex', 'acp', 'claude-code', undefined] as const) assert.ok(assemble(eng, [item('text', Buffer.from('x'))], []))
  assert.ok(assemble('acp', [item('image', PNG)], []), 'ACP tries and the agent answers')
  assert.equal(attachRefusal('codex', ['image', 'text']), undefined)
  assert.throws(() => assemble('claude-code', [item('text', Buffer.alloc(310_000, 97))], []), /more than 300 KB/)
})
test('toCodexInput: text, then an image item with a data URL (codex 0.164 UserInput)', () => {
  const e = assemble('codex', [item('image', PNG)], [])!
  const items = toCodexInput(contentOf('look', e.blocks))
  assert.deepEqual(items[0], { type: 'text', text: 'look', text_elements: [] })
  assert.equal(items[1]!.type, 'image'); assert.match(items[1]!.url!, /^data:image\/png;base64,/)
  assert.deepEqual(toCodexInput('plain'), [{ type: 'text', text: 'plain', text_elements: [] }])
})
test('toAcpPrompt: pictures only when the agent takes them, otherwise the words say so', () => {
  const e = assemble('acp', [item('image', PNG)], [])!
  const c = contentOf('look', e.blocks)
  const yes = toAcpPrompt(c, true)
  assert.deepEqual(yes.map((b) => b.type), ['text', 'image']); assert.equal(yes[1]!.mimeType, 'image/png')
  const no = toAcpPrompt(c, false)
  assert.equal(no.length, 1); assert.match(no[0]!.text!, /1 picture was not sent/)
})

// ---- goal and slash ----
test('slashFor lists only what the engine has; parseGoal reads /goal', () => {
  assert.deepEqual(slashFor('claude-code').map((c) => c.name), ['goal', 'compact'])
  for (const e of ['codex', 'opencode', 'cursor', 'acp'] as const) assert.deepEqual(slashFor(e).map((c) => c.name), ['goal'])
  assert.match(slashFor('claude-code')[0]!.desc, /agent checks/); assert.match(slashFor('opencode')[0]!.desc, /Pin a goal/)
  assert.deepEqual(parseGoal('/goal all tests pass'), { text: 'all tests pass' })
  assert.deepEqual(parseGoal('  /goal   clear '), { text: null })
  assert.deepEqual(parseGoal('/goal off'), { text: null })
  for (const t of ['/goal', '/goals x', 'do /goal x', '/compact']) assert.equal(parseGoal(t), undefined, t)
})
test('pinnedGoal only wraps a goal the engine does not hold; syncGoal follows Claude active_goal', () => {
  assert.equal(pinnedGoal({}, 'hi'), 'hi')
  assert.equal(pinnedGoal({ goal: { text: 'x', native: true, setAt: 1 } }, 'hi'), 'hi')
  assert.match(pinnedGoal({ goal: { text: 'ship\nit', native: false, setAt: 1 } }, 'hi'), /^\[Session goal, set by the owner: ship it\..*\]\n\nhi$/)
  const s: { goal?: import('@boathouse/protocol').CodeGoal } = {}
  assert.equal(syncGoal(s, null), false)
  assert.equal(syncGoal(s, { condition: 'tests green', iterations: 2, last_reason: 'two failing' }), true)
  assert.deepEqual([s.goal!.text, s.goal!.native, s.goal!.iterations, s.goal!.reason], ['tests green', true, 2, 'two failing'])
  assert.equal(syncGoal(s, null), true); assert.equal(s.goal, undefined)
})
