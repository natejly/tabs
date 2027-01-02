import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { disk } from '../../uploads/blobs.js'
import { classify, LIMITS, mediaTool, NAME, readMedia, Refused, resolveShare, shareFiles, pageText, readCapped, storePage, summarize, tempOf } from './sendmedia.js'

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32, 1)])
const made: string[] = []
const tmp = (): string => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sendmedia-'))); made.push(d); return d }
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) }) // some hold big files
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

test('the file that is read is the one that was checked, also when a folder above it was replaced', () => {
  const wt = tmp(), out = tmp()
  fs.mkdirSync(path.join(wt, 'shots')); fs.writeFileSync(path.join(wt, 'shots', 'a.txt'), 'mine'); fs.writeFileSync(path.join(out, 'a.txt'), 'made-up-note-4417')
  const rp = resolveShare('shots/a.txt', [wt])
  assert.equal(readCapped(rp, 100).toString(), 'mine')
  fs.renameSync(path.join(wt, 'shots'), path.join(wt, 'before')); fs.symlinkSync(out, path.join(wt, 'shots'))
  assert.throws(() => readCapped(rp, 100))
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

test('shareFiles copies bytes at send time, per-file failures do not stop the rest, and limits hold', async () => {
  const wt = tmp(), data = tmp(), c = fake(data)
  fs.writeFileSync(path.join(wt, 'a.png'), PNG); fs.writeFileSync(path.join(wt, '.env'), 'S=1'); fs.writeFileSync(path.join(wt, 'big.bin'), Buffer.alloc(2 * 1024 * 1024, 7))
  const r = await shareFiles(c, rec(wt), ['a.png', '.env', 'nope.png', '../x'])
  assert.equal(r.ok.length, 1); assert.equal(r.failed.length, 3)
  assert.deepEqual({ ...r.ok[0]!, id: '' }, { id: '', name: 'a.png', kind: 'image', mime: 'image/png', size: PNG.length })
  fs.writeFileSync(path.join(wt, 'a.png'), 'changed later') // the owner still sees what was sent
  assert.deepEqual(fs.readFileSync(readMedia(c, 'sess1', r.ok[0]!.id)!.path), PNG)
  assert.equal(readMedia(c, 'sess1', '../../etc/passwd'), undefined)
  assert.equal(readMedia(c, 'other', r.ok[0]!.id), undefined)
  const small = fake(data, { mediaMaxMb: 1 }) // configurable: 1 MB per file
  const big = await shareFiles(small, rec(wt), ['big.bin'])
  assert.match(big.failed[0]!.reason, /Too large \(2\.0 MB; the owner's limit in Settings is 1 MB\)/)
  assert.equal((await shareFiles(c, rec(wt), ['big.bin'])).ok[0]!.kind, 'file')
  await assert.rejects(shareFiles(c, rec(wt), []), Refused)
  await assert.rejects(shareFiles(c, rec(wt), Array(LIMITS.perCall + 1).fill('a.png')), /At most/)
})

test('a file too big to show goes as a download, of any size and whole; one that hides a key past its start is refused', async () => {
  const wt = tmp(), data = tmp(), MB = 1024 * 1024, big = 101 * MB
  fs.writeFileSync(path.join(wt, 't.txt'), 'x'.repeat(6 * MB))
  fs.writeFileSync(path.join(wt, 'film.mp4'), Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0')); fs.truncateSync(path.join(wt, 'film.mp4'), big) // sparse
  fs.writeFileSync(path.join(wt, 'huge.png'), PNG); fs.truncateSync(path.join(wt, 'huge.png'), big)
  const { ok, failed } = await shareFiles(fake(data), rec(wt), ['t.txt', 'film.mp4', 'huge.png'])
  assert.deepEqual(failed, [])
  assert.deepEqual(ok.map((f) => [f.name, f.kind, f.size, fs.statSync(readMedia(fake(data), 'sess1', f.id)!.path).size]), [['t.txt', 'file', 6 * MB, 6 * MB], ['film.mp4', 'video', big, big], ['huge.png', 'file', big, big]])
  const whole = LIMITS.whole; LIMITS.whole = 100_000
  try {
    const key = '-----BEGIN RSA PRIVATE KEY-----'
    fs.writeFileSync(path.join(wt, 'log.txt'), `${'l'.repeat(MB - 10)}${key}\n${'l'.repeat(200_000)}`) // across two pieces
    fs.writeFileSync(path.join(wt, 'pic.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(100_000)}<script>1</script></svg>`)
    const r = await shareFiles(fake(data), rec(wt), ['log.txt', 'pic.svg'])
    assert.match(r.failed[0]!.reason, /private key/)
    assert.deepEqual(r.ok.map((f) => [f.kind, f.mime]), [['file', 'application/octet-stream']], 'never drawn: only its start was looked at')
    assert.equal(fs.readdirSync(path.join(data, 'claude-code', 'media', 'sess1')).length, 4, 'nothing of the refused one stays')
  } finally { LIMITS.whole = whole }
})

test('a session over its total is refused: more than 500 MB only while it is a small part of the free disk; a full disk is said', async () => {
  const wt = tmp(), data = tmp(), was = disk.free
  fs.writeFileSync(path.join(wt, 'a.png'), PNG); fs.writeFileSync(path.join(wt, 'b.bin'), ''); fs.truncateSync(path.join(wt, 'b.bin'), 501 * 1024 * 1024)
  const keep = LIMITS.perSession; LIMITS.perSession = 2
  try {
    const r = await shareFiles(fake(data), rec(wt), ['a.png', 'a.png', 'a.png'])
    assert.equal(r.ok.length, 2); assert.match(r.failed[0]!.reason, /already sent/)
    LIMITS.perSession = keep
    disk.free = () => 4 * 1024 ** 3
    assert.match((await shareFiles(fake(data), rec(wt), ['b.bin'])).failed[0]!.reason, /already sent/)
    disk.free = () => 100
    assert.match((await shareFiles(fake(data), rec(wt), ['a.png'])).failed[0]!.reason, /disk/)
  } finally { LIMITS.perSession = keep; disk.free = was }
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

test('an html_render page is kept as plain text, never as a file the server serves as HTML', () => {
  const data = tmp(), c = fake(data)
  const p = storePage(c, rec(tmp()), '../<b> My chart', '<svg></svg><script>x()</script>')
  assert.deepEqual({ ...p, id: '' }, { id: '', name: '<b> My chart.html', kind: 'text', mime: 'text/plain', size: 31, page: true })
  assert.equal(readMedia(c, 'sess1', p.id)!.mime, 'text/plain')
  assert.equal(storePage(c, rec(tmp()), undefined, '<p>').name, 'page.html')
  refusal(() => storePage(c, rec(tmp()), 'k', '-----BEGIN PRIVATE KEY-----'), /private key/)
  assert.equal(summarize([p]), 'a page')
})

test('a page keeps its visible words for find in thread: no tags, scripts or styles, capped', () => {
  assert.equal(pageText('<style>.a{}</style><h1>Sales &amp; costs</h1><script>var secret = 1</script><p>Total <b>42</b></p><!-- note -->'), 'Sales & costs Total 42')
  assert.equal(pageText('<p>' + 'x'.repeat(100) + '</p>', 10), 'x'.repeat(10))
  assert.equal(pageText('a <script>never closed'), 'a')
})
