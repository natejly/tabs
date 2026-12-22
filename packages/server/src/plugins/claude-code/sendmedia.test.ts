import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { classify, mediaTool, NAME, readMedia, Refused, resolveShare, share, shareFiles, summarize, tempOf } from './sendmedia.js'

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32, 1)])
const tmp = (): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sendmedia-')))
const fake = (dataRoot: string, settings: Record<string, unknown> = {}): Ctx => ({ cfg: { dataRoot }, settings: { pluginSetting: (_i: string, k: string) => settings[k] } }) as unknown as Ctx
const rec = (cwd: string) => ({ id: 'sess1', cwd })
const refusal = (f: () => unknown, re: RegExp): void => assert.throws(f, (e) => e instanceof Refused && re.test(e.message))

test('a file in the worktree resolves; ../ and absolute paths outside are refused', () => {
  const wt = tmp(), out = tmp()
  fs.writeFileSync(path.join(wt, 'a.png'), PNG); fs.writeFileSync(path.join(out, 'b.png'), PNG)
  assert.equal(resolveShare('a.png', [wt]), path.join(wt, 'a.png'))
  refusal(() => resolveShare(`../${path.basename(out)}/b.png`, [wt]), /Outside/)
  refusal(() => resolveShare(path.join(out, 'b.png'), [wt]), /Outside/)
  refusal(() => resolveShare('missing.png', [wt]), /No such file/)
  refusal(() => resolveShare('a\0.png', [wt]), /path string/)
  refusal(() => resolveShare(wt, [wt]), /regular file/)
})

test('a symlink that leaves the worktree is refused, one that stays is fine', () => {
  const wt = tmp(), out = tmp()
  fs.writeFileSync(path.join(out, 'b.png'), PNG); fs.writeFileSync(path.join(wt, 'real.png'), PNG)
  fs.symlinkSync(path.join(out, 'b.png'), path.join(wt, 'esc.png'))
  fs.symlinkSync(out, path.join(wt, 'dir'))
  fs.symlinkSync(path.join(wt, 'real.png'), path.join(wt, 'ok.png'))
  refusal(() => resolveShare('esc.png', [wt]), /Outside/)
  refusal(() => resolveShare('dir/b.png', [wt]), /Outside/)
  assert.equal(resolveShare('ok.png', [wt]), path.join(wt, 'real.png'))
})

test('secrets are refused by name, by link and by folder', () => {
  const wt = tmp()
  for (const n of ['.env', '.env.local', 'id_rsa', 'server.key', 'credentials.json', '.ENV']) { fs.writeFileSync(path.join(wt, n), 'x'); refusal(() => resolveShare(n, [wt]), /secret|credential/) }
  fs.mkdirSync(path.join(wt, '.git')); fs.writeFileSync(path.join(wt, '.git', 'config'), 'x')
  refusal(() => resolveShare('.git/config', [wt]), /git/)
  fs.mkdirSync(path.join(wt, '.ssh')); fs.writeFileSync(path.join(wt, '.ssh', 'known'), 'x')
  refusal(() => resolveShare('.ssh/known', [wt]), /secret|credential/)
  fs.writeFileSync(path.join(wt, '.env'), 'K=1'); fs.symlinkSync(path.join(wt, '.env'), path.join(wt, 'shot.png'))
  refusal(() => resolveShare('shot.png', [wt]), /secret|credential/) // a harmless name that links to one
  fs.writeFileSync(path.join(wt, '.env.example'), 'K='); assert.equal(resolveShare('.env.example', [wt]), path.join(wt, '.env.example')) // the template is not a secret
})

test('the data folder is refused from outside, even when listed as a root of nothing', () => {
  const wt = tmp(), data = tmp()
  fs.writeFileSync(path.join(data, 'tabs.db'), 'x'); fs.symlinkSync(path.join(data, 'tabs.db'), path.join(wt, 'pic.png'))
  refusal(() => resolveShare('pic.png', [wt], data), /Outside|secret/)
})

test('the session temp folder is allowed', () => {
  const wt = tmp(), t = tempOf('sess-tmp-test')
  fs.mkdirSync(t, { recursive: true })
  try { fs.writeFileSync(path.join(t, 's.png'), PNG); assert.equal(resolveShare(path.join(t, 's.png'), [wt, t]), path.join(fs.realpathSync(t), 's.png')) } finally { fs.rmSync(t, { recursive: true, force: true }) }
})

test('type comes from the bytes, never the name', () => {
  assert.deepEqual(classify(PNG, 'txt'), { ext: 'png', kind: 'image', mime: 'image/png' })
  assert.equal(classify(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), '').ext, 'jpg')
  assert.equal(classify(Buffer.from('GIF89a......'), '').ext, 'gif')
  assert.equal(classify(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 '), '').kind, 'image')
  assert.equal(classify(Buffer.from('RIFF\x10\x00\x00\x00WAVEfmt '), '').kind, 'audio')
  assert.equal(classify(Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0'), '').kind, 'video')
  assert.equal(classify(Buffer.from('\0\0\0\x14ftypqt  \0\0\0\0'), '').ext, 'mov')
  assert.equal(classify(Buffer.from('\0\0\0\x14ftypM4A \0\0\0\0'), '').kind, 'audio')
  assert.equal(classify(Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.from('\0\0webm\0')]), '').ext, 'webm')
  assert.equal(classify(Buffer.from('%PDF-1.4\n'), 'png').kind, 'pdf')
  assert.equal(classify(Buffer.from('a,b\n1,2\n'), 'csv').ext, 'csv')
  assert.equal(classify(Buffer.from('# hi'), 'md').ext, 'md')
  assert.equal(classify(Buffer.from('{"a":1}'), 'json').kind, 'text')
  assert.equal(classify(Buffer.from([0, 1, 2, 3, 250, 251]), 'dat').kind, 'file')
  assert.equal(classify(Buffer.from('PK\x03\x04zz'), 'zip').kind, 'file')
  assert.ok(NAME.test(`${'0123456789abcdef'}.png`) && !NAME.test('../x.png') && !NAME.test('0123456789abcdef.html'))
})

test('programs, key material and scripted SVG are refused', () => {
  refusal(() => classify(Buffer.from('\x7fELF....'), ''), /Programs/)
  refusal(() => classify(Buffer.from('MZ......'), 'png'), /Programs/)
  refusal(() => classify(Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nabc'), 'txt'), /private key/)
  refusal(() => classify(Buffer.alloc(0), ''), /empty/)
  assert.equal(classify(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'), 'svg').mime, 'image/svg+xml')
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>', '<svg><foreignObject/></svg>', '<svg><a href="javascript:x"/></svg>', '<svg><image href="https://evil/x.png"/></svg>', '<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>']) refusal(() => classify(Buffer.from(bad), 'svg'), /SVG/)
})

test('shareFiles copies bytes at send time, per-file failures do not stop the rest, and limits hold', () => {
  const wt = tmp(), data = tmp(), c = fake(data)
  fs.writeFileSync(path.join(wt, 'a.png'), PNG); fs.writeFileSync(path.join(wt, '.env'), 'S=1'); fs.writeFileSync(path.join(wt, 'big.bin'), Buffer.alloc(2 * 1024 * 1024, 7))
  const r = shareFiles(c, rec(wt), ['a.png', '.env', 'nope.png', '../x'])
  assert.equal(r.ok.length, 1); assert.equal(r.failed.length, 3)
  assert.deepEqual({ ...r.ok[0]!, id: '' }, { id: '', name: 'a.png', kind: 'image', mime: 'image/png', size: PNG.length })
  fs.writeFileSync(path.join(wt, 'a.png'), 'changed later') // the owner still sees what was sent
  assert.deepEqual(fs.readFileSync(readMedia(c, 'sess1', r.ok[0]!.id)!.path), PNG)
  assert.equal(readMedia(c, 'sess1', '../../etc/passwd'), undefined)
  assert.equal(readMedia(c, 'other', r.ok[0]!.id), undefined)
  const small = fake(data, { mediaMaxMb: 1 }) // the owner may set a limit: 1 MB per file
  const big = shareFiles(small, rec(wt), ['big.bin'])
  assert.match(big.failed[0]!.reason, /Too large/)
  assert.equal(shareFiles(c, rec(wt), ['big.bin']).ok[0]!.kind, 'file')
  assert.throws(() => shareFiles(c, rec(wt), []), Refused)
  assert.equal(shareFiles(c, rec(wt), Array(11).fill('a.png')).ok.length, 11) // was capped at 10 files per call
})

test('with no limit set nothing is refused for size or count: a text file past the old 5 MB cap, and more files than a session once could send', () => {
  const wt = tmp(), data = tmp(), c = fake(data)
  const text = 'x'.repeat(6 * 1024 * 1024)
  fs.writeFileSync(path.join(wt, 't.txt'), text)
  const t = shareFiles(c, rec(wt), ['t.txt'])
  assert.deepEqual([t.failed.length, t.ok[0]!.kind, t.ok[0]!.size], [0, 'text', text.length])
  fs.writeFileSync(path.join(wt, 'a.png'), PNG)
  for (let i = 0; i < 11; i++) assert.equal(shareFiles(c, rec(wt), Array(10).fill('a.png')).ok.length, 10) // 110 files: was capped at 100 per session
})

test('a file past the whole-read size is copied in chunks: same bytes, media keeps its kind, text becomes a download, key material is still refused', () => {
  const wt = tmp(), data = tmp(), c = fake(data)
  const was = share.wholeBytes
  share.wholeBytes = 1024 * 1024 // really 64 MB: lowered so the chunked path runs on small files
  try {
    const video = Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(9 * 1024 * 1024, 5)]) // an mp4 header, then 9 MB: more than one 4 MB chunk
    fs.writeFileSync(path.join(wt, 'v.mp4'), video)
    const v = shareFiles(c, rec(wt), ['v.mp4'])
    assert.deepEqual([v.ok[0]!.kind, v.ok[0]!.mime, v.ok[0]!.size], ['video', 'video/mp4', video.length])
    assert.ok(fs.readFileSync(readMedia(c, 'sess1', v.ok[0]!.id)!.path).equals(video))
    fs.writeFileSync(path.join(wt, 'log.txt'), 'line\n'.repeat(400_000))
    assert.equal(shareFiles(c, rec(wt), ['log.txt']).ok[0]!.kind, 'file') // too big to vet whole as text: offered as a download, never shown inline
    // a key that straddles two chunks is found
    const at = 4 * 1024 * 1024 - 10
    fs.writeFileSync(path.join(wt, 'dump.txt'), 'a'.repeat(at) + '-----BEGIN RSA PRIVATE KEY-----\n' + 'b'.repeat(1024 * 1024))
    const k = shareFiles(c, rec(wt), ['dump.txt'])
    assert.match(k.failed[0]!.reason, /private key/)
    assert.equal(fs.readdirSync(path.join(data, 'claude-code', 'media', 'sess1')).length, 2, 'the refused copy is removed')
    fs.writeFileSync(path.join(wt, 'tool'), Buffer.concat([Buffer.from('\x7fELF', 'latin1'), Buffer.alloc(2 * 1024 * 1024)]))
    assert.match(shareFiles(c, rec(wt), ['tool']).failed[0]!.reason, /Programs/)
  } finally { share.wholeBytes = was }
})

test('summaries read like words', () => {
  assert.equal(summarize([{ kind: 'image' }, { kind: 'image' }]), '2 images')
  assert.equal(summarize([{ kind: 'video' }]), 'a video')
  assert.equal(summarize([{ kind: 'image' }, { kind: 'image' }, { kind: 'pdf' }]), '2 images and a PDF')
})

test('the tool says what it is for and where files may live', () => {
  const t = mediaTool('abc')
  assert.equal(t.name, 'send_to_owner')
  assert.match(t.description, /screenshot/); assert.match(t.description, /not for every file/); assert.match(t.description, new RegExp(tempOf('abc').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.deepEqual((t.inputSchema as { required: string[] }).required, ['files'])
})
