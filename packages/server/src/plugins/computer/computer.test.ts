import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { BotFile, Entry } from '@boathouse/protocol'
import type { BoxResponse } from '@boathouse/protocol'
import { boxName, boxPath, COPY_CALL_MAX, createDockerBox, type DockerBinFn, type DockerFn } from './docker.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { hello, png } from '../../uploads/fixtures/make-fixtures.js'
import { zipFiles } from '../../uploads/zip.js'
import { deliverTool, readExpanded, uniqueNames } from './deliver.js'
import { impliesDeliverable, keep, offer, parseScan, scanScript } from './detect.js'
import computer, { dockerInstalled } from './index.js'
import { diskFiles } from '../files/disk.js'
import { filesDir } from '../files/paths.js'

process.env.BOATHOUSE_BIN_DIRS = '' // "not installed" tests set PATH to an empty dir; the extra bin dirs would still find a real install
// ---- path validation ----
test('boxPath: home and /tmp only, relative and ~ resolve, traversal and NUL rejected', () => {
  assert.equal(boxPath('report.pdf'), '/home/box/report.pdf')
  assert.equal(boxPath('~/a/../b.txt'), '/home/box/b.txt')
  assert.equal(boxPath('/tmp/outputs/x.png'), '/tmp/outputs/x.png')
  assert.equal(boxPath('/home/box/dir/'), '/home/box/dir')
  for (const bad of ['/etc/passwd', '../../etc/passwd', '/home/box/../../etc/shadow', '/tmpfoo/x', '/home/boxx/x', '', ' ', 'a\0b', '/root/.ssh/id_rsa'])
    assert.throws(() => boxPath(bad), /outside the box home|Give a file path/, bad)
})

// ---- Box.copyOut over a fake docker ----
/** A one-entry tar like `tar --no-dereference` prints: type '0' regular, '2' symlink. */
const tarOf = (data: Buffer, type = '0', long = false): Buffer => {
  const head = (n: number, t: string) => { const h = Buffer.alloc(512); h.write('f', 0); h.write(n.toString(8).padStart(11, '0'), 124); h.write(t, 156); return h }
  const pad = (n: number) => Buffer.alloc((512 - (n % 512)) % 512)
  const name = Buffer.from('/home/box/a-long-name\0')
  return Buffer.concat([...(long ? [head(name.length, 'L'), name, pad(name.length)] : []), head(data.length, type), data, pad(data.length), Buffer.alloc(1024)])
}
function dockerFor(probe: string, bytes: Buffer = Buffer.from('DATA')) {
  const calls: string[][] = []
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return { ...ok, stdout: 'true' }
    if (args[0] === 'exec' && args[3] === '-c') return { ...ok, stdout: probe }
    return ok
  }
  const dockerBin: DockerBinFn = async (args, o) => {
    calls.push(args)
    return bytes.length > o.maxBytes ? { stdout: Buffer.alloc(0), stderr: '', code: null, truncated: true } : { stdout: bytes, stderr: '', code: 0, truncated: false }
  }
  return { calls, box: createDockerBox('img', { lazyStart: true, docker, dockerBin }) }
}
test('copyOut: copies a plain file as raw bytes; refuses symlinks, directories, missing, oversize and outside paths', async () => {
  const raw = Buffer.from([0, 255, 128, 10, 13])
  const ok = dockerFor('file 5\n', tarOf(raw))
  assert.deepEqual(await ok.box.copyOut!('a', 'x.bin'), raw)
  assert.deepEqual(ok.calls.at(-1)!.slice(0, 3), ['exec', 'boathouse-box-a', 'sh'])
  assert.equal(ok.calls.at(-1)!.at(-1), '/home/box/x.bin')
  assert.match(ok.calls.at(-1)!.join(' '), /tar -C \/ -cf -/)
  // a file swapped for a symlink between the probe and the copy arrives as a link entry
  await assert.rejects(dockerFor('file 5\n', tarOf(Buffer.alloc(0), '2')).box.copyOut!('a', '/home/box/s'), /not a regular file/)
  assert.deepEqual(await dockerFor('file 5\n', tarOf(raw, '0', true)).box.copyOut!('a', '/home/box/long'), raw)
  await assert.rejects(dockerFor('link\n').box.copyOut!('a', '/home/box/l'), /symlink/)
  await assert.rejects(dockerFor('notfile\n').box.copyOut!('a', '/home/box/d'), /not a regular file/)
  await assert.rejects(dockerFor('missing\n').box.copyOut!('a', '/home/box/m'), /does not exist/)
  await assert.rejects(dockerFor('file 2000000\n').box.copyOut!('a', '/home/box/big', { maxBytes: 1_000_000 }), /too large/)
  await assert.rejects(dockerFor('file 5\n', Buffer.alloc(70_000)).box.copyOut!('a', '/home/box/g', { maxBytes: 10 }), /grew past/)
  const out = dockerFor('file 5\n')
  await assert.rejects(out.box.copyOut!('a', '/etc/passwd'), /outside the box home/)
  assert.ok(!out.calls.some((c) => c[0] === 'exec'), 'nothing reached docker')
})

// ---- zip ----
test('zipFiles makes a zip that unzip accepts, with safe names', { skip: !fs.existsSync('/usr/bin/unzip') }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'))
  const f = path.join(dir, 'a.zip')
  fs.writeFileSync(f, zipFiles([{ name: 'x/a.txt', data: Buffer.from('hello hello hello hello') }, { name: '../../evil.txt', data: Buffer.from('z') }, { name: 'b.bin', data: Buffer.from([1, 2, 3]) }]))
  assert.match(execFileSync('unzip', ['-t', f]).toString(), /No errors detected/)
  assert.match(execFileSync('unzip', ['-l', f]).toString(), /evil\.txt/)
  assert.ok(!/\.\./.test(execFileSync('unzip', ['-l', f]).toString()))
  fs.rmSync(dir, { recursive: true })
})

// ---- auto-detect filter ----
test('keep/offer: ignores dotfiles, caches, node_modules, empty files and other roots; media always, others only on a hand-over message', () => {
  const f = (p: string, size = 10) => ({ path: p, size })
  assert.ok(keep(f('/home/box/report.pdf')))
  assert.ok(keep(f('/tmp/outputs/chart.png')))
  for (const p of ['/home/box/.bashrc', '/home/box/.cache/x.png', '/home/box/proj/node_modules/a/b.md', '/home/box/x/__pycache__/a.csv', '/tmp/scratch.pdf', '/etc/x.pdf', '/home/box/.git/config'])
    assert.ok(!keep(f(p)), p)
  assert.ok(keep(f('/home/box/huge.zip', 100 * 1048576 + 1))) // the box hands a big one over itself
  assert.ok(!keep(f('/home/box/empty.pdf', 0)))
  const found = [f('/home/box/report.pdf'), f('/home/box/chart.png'), f('/home/box/run.py'), f('/home/box/.hidden.pdf')]
  assert.deepEqual(offer(found, 'ok').map((x) => x.path), ['/home/box/report.pdf', '/home/box/chart.png'])
  assert.deepEqual(offer([f('/home/box/run.py'), f('/home/box/notes.log')], 'Hello!'), [])
  assert.deepEqual(offer([f('/home/box/run.py')], 'I saved the script to /home/box/run.py').length, 1)
  assert.deepEqual(offer(found, 'ok', new Set(['/home/box/report.pdf'])).map((x) => x.path), ['/home/box/chart.png'])
  assert.ok(impliesDeliverable('Done! The report is ready.') && !impliesDeliverable('Sure, anything else?'))
})
test('scanScript/parseScan: measured on the box clock, NUL-separated records', () => {
  assert.match(scanScript(12.2), /\$\(\( \$\(date \+%s\) - 13 - 2 \)\)/)
  assert.match(scanScript(1), /-newermt "@\$since"/)
  assert.deepEqual(parseScan('12\t/home/box/a b.pdf\0 7\t/tmp/outputs/c.csv\0junk\0'), [{ size: 12, path: '/home/box/a b.pdf' }, { size: 7, path: '/tmp/outputs/c.csv' }])
})
test('readExpanded / uniqueNames', () => {
  assert.deepEqual(readExpanded('\0F/home/box/a.md\0', ['/home/box/a.md']), { files: ['/home/box/a.md'], folders: false })
  assert.equal(readExpanded('\0F/home/box/d/a.md\0F/home/box/d/b.md\0', ['/home/box/d']).folders, true)
  assert.throws(() => readExpanded('\0M/home/box/x\0', []), /does not exist/)
  assert.throws(() => readExpanded('\0L/home/box/x\0', []), /symlink/)
  assert.throws(() => readExpanded('\0F/home/box/d/a.md\0X/home/box/d\0', []), /\/home\/box\/d cannot be read/)
  // a login shell's words before the list and the rebuild notice after it are not records; anything else that is not one is a file lost, so it is refused
  assert.deepEqual(readExpanded('Loading\n\0F/home/box/a.md\0\n[notice: this computer will be rebuilt]', ['/home/box/a.md']).files, ['/home/box/a.md'])
  assert.throws(() => readExpanded('\0F/home/box/a.md\0hi\nF/home/box/b.md\0F/home/box/c.md\0', []), /could not be listed/)
  assert.throws(() => readExpanded('the profile ended the shell\n', []), /could not be listed/)
  assert.deepEqual(uniqueNames(['a.pdf', 'a.pdf', 'b']), ['a.pdf', 'a (2).pdf', 'b'])
})

// ---- the deliver tool ----
class ScriptBox extends FakeBox {
  files = new Map<string, Buffer>()
  execs: string[] = []
  override async exec(_a: string, command: string) {
    this.execs.push(command)
    const out = command.includes('for p in') ? `\0${[...this.files.keys()].filter((p) => command.includes(`'${p}'`) || [...command.matchAll(/'([^']+)'/g)].some((m) => p.startsWith(`${m[1]}/`))).map((p) => `F${p}\0`).join('')}` : ''
    return { output: out, exitCode: 0 }
  }
  override copyOut = async (_a: string, p: string) => {
    const b = this.files.get(boxPath(p))
    if (!b) throw new Error('missing')
    return b
  }
}
function setup() {
  const box = new ScriptBox()
  const m = makeCtx(new FakeClaude([]), box)
  const main = m.ctx.agents.ensureMain()
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const turn = (sources: string[] = []): TurnState => ({ quiet: false, tainted: sources.length > 0, sources: new Set(sources), source: 'user' })
  /** The widget cards the deliver tool posted, oldest first (read from the transcript: the card is posted by the files plugin, not c.widget). */
  const cards = () => m.ctx.tx.page(main.id, undefined, 200, main.currentSessionId).filter((e) => e.body.kind === 'widget').sort((a, b) => a.seq - b.seq).map((e) => ({ type: (e.body as any).type as string, pluginId: (e.body as any).pluginId as string, state: (e.body as any).state as string, data: (e.body as any).data as any }))
  const run = (input: Record<string, unknown>, tu = turn(), authorizedBy = 'standing') =>
    deliverTool.run(input, { ctx: m.ctx, t, turn: tu, authorizedBy, signal: new AbortController().signal, toolUseId: 'tu1', widget: () => { throw new Error('deliver must not use c.widget') } } as unknown as ToolCtx)
  /** The turn ran a box tool (only such turns are scanned at the end). */
  const usedBox = (tu: TurnState) => computer.tools.find((x) => x.name === 'box_list_directory')!.run({ path: '/home/box' }, { ctx: m.ctx, t, turn: tu } as unknown as ToolCtx)
  const rows = () => diskFiles(m.ctx).list(main.id)
  return { ...m, box, main, t, turn, run, cards, rows, usedBox }
}
test('deliver: text becomes a versioned Bot file; pdf and png keep their original with the right kind; zip is an other blob; a Delivered card lists them', async () => {
  const s = setup()
  try {
    s.box.files.set('/home/box/notes.md', Buffer.from('# hi'))
    s.box.files.set('/home/box/out/report.pdf', hello())
    s.box.files.set('/tmp/outputs/chart.png', png())
    s.box.files.set('/home/box/bundle.zip', Buffer.from('PK\x03\x04junk'))
    const r = await s.run({ paths: ['notes.md', '/home/box/out/report.pdf', '/tmp/outputs/chart.png', 'bundle.zip'], note: 'Q3' })
    assert.match(r, /Delivered to the owner: notes\.md/)
    const by = Object.fromEntries(s.rows().map((f) => [f.name, f]))
    assert.equal(by['notes.md']!.kind, 'md'); assert.equal(by['notes.md']!.text, '# hi'); assert.equal(by['notes.md']!.version, 1)
    assert.equal(by['report.pdf']!.kind, 'pdf'); assert.ok(by['report.pdf']!.blobId)
    assert.equal(by['chart.png']!.kind, 'image')
    assert.equal(by['bundle.zip']!.kind, 'other'); assert.equal(by['bundle.zip']!.mediaType, 'application/zip')
    assert.ok(s.rows().every((f) => f.delivered))
    assert.equal(s.cards()[0]!.type, 'files.delivered') // one neutral type; old computer.delivered rows still render (alias)
    assert.equal(s.cards()[0]!.pluginId, 'files')
    assert.deepEqual(s.cards()[0]!.data.files.map((f: any) => f.name), ['notes.md', 'report.pdf', 'chart.png', 'bundle.zip'])
    assert.equal(s.cards()[0]!.data.note, 'Q3')
    assert.equal(s.ctx.inbox.list({ includeArchived: true }).filter((i) => i.kind === 'file').length, 0) // the card is the owner's only signal: no Inbox row (pingReason covers the phone)
    s.box.files.set('/home/box/notes.md', Buffer.from('# hi 2'))
    await s.run({ paths: ['notes.md'] })
    assert.equal(s.rows().find((f) => f.name === 'notes.md')!.version, 2) // same name: a new version
  } finally { s.cleanup() }
})
test('deliver: files already under ~/files are in the Bot\'s folder on disk: adopted where they are, nothing copied out, nothing stored twice', async () => {
  const s = setup()
  try {
    const dir = filesDir(s.ctx.cfg.dataRoot, { id: s.main.id, shared: false })
    fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'reports', 'q3.md'), '# Q3 from the shell')
    fs.writeFileSync(path.join(dir, 'reports', 'data.bin'), Buffer.from([0, 1, 2]))
    fs.writeFileSync(path.join(dir, 'reports', 'doc.pdf'), hello())
    for (const f of ['q3.md', 'data.bin', 'doc.pdf']) s.box.files.set(`/home/box/files/reports/${f}`, Buffer.from('NOT READ: the host file is the truth'))
    let copies = 0
    s.box.copyOut = async () => { copies++; throw new Error('must not copy') }
    const r = await s.run({ paths: ['files/reports/q3.md', '~/files/reports/data.bin', '/home/box/files/reports/doc.pdf'] }, s.turn(['web']))
    assert.match(r, /Delivered to the owner: q3\.md \(19 B\), data\.bin.*doc\.pdf/)
    assert.equal(copies, 0)
    const by = Object.fromEntries(s.rows().map((f) => [f.path, f]))
    assert.deepEqual(Object.keys(by).sort(), ['reports/data.bin', 'reports/doc.pdf', 'reports/q3.md'], 'one row per file, at its own path')
    assert.deepEqual([by['reports/q3.md']!.text, by['reports/q3.md']!.kind, by['reports/q3.md']!.author, by['reports/q3.md']!.source, !!by['reports/q3.md']!.delivered], ['# Q3 from the shell', 'md', 'bot', 'web', true])
    assert.equal(by['reports/data.bin']!.kind, 'other')
    assert.equal(by['reports/doc.pdf']!.kind, 'pdf'); assert.ok(by['reports/doc.pdf']!.blobId, 'a PDF also gets its text extracted')
    assert.equal(fs.readFileSync(path.join(dir, 'reports', 'q3.md'), 'utf8'), '# Q3 from the shell')
    assert.equal(fs.existsSync(path.join(dir, 'q3.md')), false, 'no second copy at the root')
    diskFiles(s.ctx).reconcile({ id: s.main.id, shared: false })
    assert.equal(s.rows().length, 3, 'the folder scan does not add the PDF a second time')
    // a path that tries to leave the folder is not a ~/files path
    await assert.rejects(s.run({ paths: ['files/../../etc/passwd'] }), /outside|does not exist|missing/)
  } finally { s.cleanup() }
})
test('deliver: a PDF in ~/files too big to read is delivered in place, and the Bot is told it has no preview or text', async () => {
  const s = setup()
  try {
    const dir = filesDir(s.ctx.cfg.dataRoot, { id: s.main.id, shared: false }), abs = path.join(dir, 'atlas.pdf'), size = 100 * 1_048_576 + 1
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(abs, '%PDF-1.7\n'); fs.truncateSync(abs, size) // sparse
    fs.writeFileSync(path.join(dir, 'doc.pdf'), hello())
    for (const f of ['atlas.pdf', 'doc.pdf']) s.box.files.set(`/home/box/files/${f}`, Buffer.from('NOT READ'))
    const ino = fs.statSync(abs).ino
    const r = await s.run({ paths: ['files/atlas.pdf', 'files/doc.pdf'] })
    assert.match(r, /^Delivered to the owner: atlas\.pdf \(100\.0 MB\), doc\.pdf/)
    assert.match(r, /\natlas\.pdf is over 100 MB, too big to read here: it was delivered as it is, in place and unchanged, with no preview and no extracted text\./)
    assert.equal(r.split('\n').length, 2, 'only the big one has a note')
    assert.deepEqual(s.cards()[0]!.data.files.map((f: any) => [f.name, f.size, f.kind]), [['atlas.pdf', size, 'other'], ['doc.pdf', hello().length, 'pdf']])
    assert.deepEqual([fs.statSync(abs).ino, fs.statSync(abs).size], [ino, size])
  } finally { s.cleanup() }
})
test('deliver: a folder needs zip=true past 10 files; zip=true packs one archive', async () => {
  const s = setup()
  try {
    for (let i = 0; i < 12; i++) s.box.files.set(`/home/box/proj/f${i}.txt`, Buffer.from(`n${i}`))
    await assert.rejects(s.run({ paths: ['proj'] }), /zip=true/)
    await s.run({ paths: ['proj'], zip: true })
    const z = s.rows().find((f) => f.name === 'proj.zip')!
    assert.equal(z.kind, 'other')
    assert.equal(s.rows().length, 1)
    assert.equal(s.cards().at(-1)!.data.zipped, true)
  } finally { s.cleanup() }
})
test('deliver: loose files have no total, a zip stops at 500 MB, and outside paths are refused; a narrow plugin list still delivers (Files is part of Core)', async () => {
  const s = setup()
  try {
    const big = Buffer.alloc(COPY_CALL_MAX / 3 + 1)
    for (const n of ['a', 'b', 'c']) s.box.files.set(`/home/box/${n}.bin`, big)
    const r = await s.run({ paths: ['a.bin', 'b.bin', 'c.bin'] })
    assert.match(r, /^Delivered to the owner: a\.bin \(166\.7 MB\), b\.bin \(166\.7 MB\), c\.bin \(166\.7 MB\)/)
    assert.doesNotMatch(r, /Not delivered/)
    assert.equal(s.rows().length, 3)
    await assert.rejects(s.run({ paths: ['a.bin', 'b.bin', 'c.bin'], zip: true }), /Over 500 MB/)
    await assert.rejects(s.run({ paths: ['/etc/passwd'] }), /outside the box home/)
    await assert.rejects(s.run({ paths: [] }), /1-50 paths/)
    // Files is part of Core, so a narrow stored list still delivers
    s.ctx.agents.update(s.main.id, { plugins: ['core', 'computer'] })
    s.t.agent = s.ctx.agents.get(s.main.id)!
    assert.match(await s.run({ paths: ['a.bin'] }), /Delivered to the owner: a\.bin/)
  } finally { s.cleanup() }
})
test('deliver: files from a tainted turn keep the source; only an owner click can carry one forward, never the model', async () => {
  const s = setup()
  try {
    s.box.files.set('/home/box/a.md', Buffer.from('a'))
    s.box.files.set('/home/box/b.pdf', hello())
    s.box.files.set('/home/box/c.zip', Buffer.from('PKzip'))
    s.box.files.set('/home/box/d.md', Buffer.from('d'))
    await s.run({ paths: ['a.md', 'b.pdf', 'c.zip'] }, s.turn(['web']))
    assert.deepEqual(s.rows().map((f) => f.source), ['web', 'web', 'web'])
    await s.run({ paths: ['d.md'], _source: 'evil' }, s.turn(), 'standing') // the model cannot set it
    assert.equal(s.rows().find((f) => f.name === 'd.md')!.source, undefined)
    await s.run({ paths: ['d.md'], _source: 'google' }, s.turn(), 'owner') // a card click carries the original turn's
    assert.equal(s.rows().find((f) => f.name === 'd.md')!.source, 'google')
  } finally { s.cleanup() }
})

// ---- the auto-detect card and its actions ----
test('turnEnd posts a quiet card for undelivered media; delivered ones are left out; Deliver all / Pick / Dismiss work', async () => {
  const s = setup()
  try {
    const app = createApp(s.ctx, 'tok')
    const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const post = (id: string, action: string, input?: unknown) => app.request(`/api/widgets/${id}/action`, { method: 'POST', headers: H, body: JSON.stringify({ action, input }) })
    s.box.files.set('/home/box/report.pdf', hello())
    s.box.files.set('/home/box/chart.png', png())
    s.box.files.set('/home/box/data.csv', Buffer.from('a,b\n1,2'))
    const real = s.box.exec.bind(s.box)
    s.box.exec = async (a: string, c: string) => (c.includes('-newermt') ? { output: ['report.pdf', 'chart.png', 'data.csv'].map((n) => `10\t/home/box/${n}\0`).join(''), exitCode: 0 } : real(a, c))
    const first = (await import('./index.js')).default
    assert.equal(first, computer)
    const entries = () => s.ctx.tx.page(s.main.id, undefined, 100, s.main.currentSessionId).filter((e: Entry) => e.body.kind === 'widget' && e.body.type === 'computer.newfiles')
    const turn = s.turn()
    await s.usedBox(turn)
    await computer.turnEnd!(s.ctx, s.t, turn, { finalText: 'Done.', startedAt: Date.now() - 5000, signal: new AbortController().signal })
    const card = entries()[0]!
    assert.equal(card.body.kind === 'widget' && card.body.fallback, `3 new files in ${s.main.name}'s computer: report.pdf, chart.png, data.csv`)
    assert.equal((await post(card.entryId, 'pick', { sel: '5' })).status, 500) // out of range: nothing delivered
    assert.equal(s.rows().length, 0)
    assert.equal((await post(card.entryId, 'pick', { sel: '0,2' })).status, 200)
    assert.deepEqual(s.rows().map((f) => f.name).sort(), ['data.csv', 'report.pdf'])
    assert.equal((entries()[0]!.body as any).state, 'done')
    // delivered in the same turn: not offered again
    await s.run({ paths: ['report.pdf', 'chart.png', 'data.csv'] }, turn)
    await computer.turnEnd!(s.ctx, s.t, turn, { finalText: 'Done.', startedAt: Date.now() - 5000, signal: new AbortController().signal })
    assert.equal(entries().length, 1)
    // dismiss
    const t2 = s.turn()
    await s.usedBox(t2)
    await computer.turnEnd!(s.ctx, s.t, t2, { finalText: 'Done.', startedAt: Date.now() - 5000, signal: new AbortController().signal })
    const c2 = entries().at(-1)!
    assert.equal((await post(c2.entryId, 'dismiss')).status, 200)
    assert.equal((c2 && s.ctx.tx.get(c2.entryId)!.body as any).note, 'Dismissed')
    // Deliver all
    const t3 = s.turn(['web'])
    await s.usedBox(t3)
    await computer.turnEnd!(s.ctx, s.t, t3, { finalText: 'Done.', startedAt: Date.now() - 5000, signal: new AbortController().signal })
    const c3 = entries().at(-1)!
    assert.equal((await post(c3.entryId, 'deliverAll')).status, 200)
    assert.equal(s.rows().find((f) => f.name === 'chart.png')!.source, 'web') // the card remembered the taint
  } finally { s.cleanup() }
})
test('turnEnd stays quiet when nothing is new or the box is not running', async () => {
  const s = setup()
  try {
    const sig = new AbortController().signal
    s.box.exec = async () => ({ output: '', exitCode: 0 })
    const t2 = s.turn()
    await s.usedBox(t2)
    await computer.turnEnd!(s.ctx, s.t, t2, { finalText: 'Done.', startedAt: Date.now(), signal: sig })
    s.box.state = async () => 'absent' as never
    s.box.exec = async () => { throw new Error('must not run') }
    const t3 = s.turn()
    await s.usedBox(t3)
    await computer.turnEnd!(s.ctx, s.t, t3, { finalText: 'Done.', startedAt: Date.now(), signal: sig })
    s.box.state = async () => 'running' as never
    await computer.turnEnd!(s.ctx, s.t, s.turn(), { finalText: 'Done.', startedAt: Date.now(), signal: sig }) // never touched the box: no scan
    assert.equal(s.ctx.tx.page(s.main.id, undefined, 100, s.main.currentSessionId).filter((e: Entry) => e.body.kind === 'widget').length, 0)
  } finally { s.cleanup() }
})

// ---- the sandbox slot ----
const auth = { authorization: 'Bearer tok' }
const call = (ctx: ReturnType<typeof makeCtx>['ctx'], method: string, path: string) => createApp(ctx, 'tok').request(path, { method, headers: auth })
test('box_* tools call the sandbox slot', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'uname -a' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['uname -a'])
  } finally { cleanup() }
})

test('a Bot overridden to a missing sandbox provider gets the SlotError text as the tool result', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { capabilities: { sandbox: 'nope' }, approvalModes: { box_shell: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1]!.messages), /provider \\"nope\\" is not available/)
  } finally { cleanup() }
})

test('deleting a Bot calls the provider reset; /box and /box/reset answer from the plugin', async () => {
  const box = new FakeBox()
  const resets: string[] = []
  box.reset = async (id?: string) => void resets.push(id!)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    const id = ctx.agents.create({ name: 'B' }).id
    const r = await call(ctx, 'GET', `/api/agents/${id}/box`)
    assert.deepEqual(await r.json() as BoxResponse, { state: 'running', provider: 'fake', label: 'fake-box' })
    assert.equal((await call(ctx, 'POST', `/api/agents/${id}/box/reset`)).status, 200)
    assert.deepEqual(resets, [id])
    assert.equal((await call(ctx, 'POST', `/api/agents/nope/box/reset`)).status, 404)
    const st = await call(ctx, 'POST', `/api/agents/${id}/box/stop`)
    assert.equal(st.status, 200)
    assert.ok((await st.json() as BoxResponse).state)
    assert.equal((await call(ctx, 'POST', `/api/agents/nope/box/stop`)).status, 404)
    const kinds = ctx.audit.list({ agentId: id }).map((e) => e.kind)
    assert.ok(kinds.includes('box_stop') && kinds.includes('box_reset'))
    // provider not installed: GET never throws, reset is a 503
    ctx.agents.update(id, { capabilities: { sandbox: 'nope' } })
    assert.deepEqual(await (await call(ctx, 'GET', `/api/agents/${id}/box`)).json(), { state: 'unavailable', provider: 'nope', label: '' })
    assert.equal((await call(ctx, 'POST', `/api/agents/${id}/box/reset`)).status, 503)
    ctx.agents.update(id, { capabilities: {} })
    assert.equal((await call(ctx, 'DELETE', `/api/agents/${id}`)).status, 200)
    assert.deepEqual(resets, [id, id])
  } finally { cleanup() }
})

test('box reset/stop surface the sandbox failure reason as a 503, not Internal error', async () => {
  const box = new FakeBox()
  const boom = async () => { throw new Error('chown: changing ownership of /home/box/files: Operation not permitted') }
  box.reset = boom
  box.stop = boom
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), box)
  try {
    const id = ctx.agents.create({ name: 'B' }).id
    for (const act of ['reset', 'stop']) {
      const r = await call(ctx, 'POST', `/api/agents/${id}/box/${act}`)
      assert.equal(r.status, 503)
      assert.match(JSON.stringify(await r.json()), /Operation not permitted/)
    }
  } finally { cleanup() }
})

test('the docker provider labels with boxName and the plugin consumes only the sandbox', () => {
  assert.equal(createDockerBox('img', { lazyStart: true }).label('a1'), boxName('a1'))
  assert.deepEqual(computer.consumes, ['sandbox'])
  assert.deepEqual(computer.provides?.map((p) => `${p.slot}:${p.id}`), ['sandbox:docker', 'sandbox:apple-container', 'browser:box'])
})

test('sandbox engine: Docker is only ready when the docker CLI is on PATH', () => {
  const saved = process.env.PATH
  try {
    process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'nodocker-'))
    assert.equal(dockerInstalled(), false)
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'docker-'))
    fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\n', { mode: 0o755 })
    process.env.PATH = bin
    assert.equal(dockerInstalled(), true)
  } finally {
    process.env.PATH = saved
  }
})

test('live view: without the container CLI the display route names Apple containers', async () => {
  const saved = process.env.PATH
  const m = makeCtx(new FakeClaude([]), undefined, undefined, { sandbox: 'apple-container' })
  try {
    process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'nocontainer-'))
    const main = m.ctx.agents.ensureMain()
    const r = await createApp(m.ctx, 'tok').request(`/api/agents/${main.id}/display`, { headers: { authorization: 'Bearer tok' } })
    assert.equal(r.status, 200)
    const body = (await r.json()) as { imageHint?: string }
    assert.match(body.imageHint ?? '', /Apple containers/)
  } finally {
    process.env.PATH = saved
    m.cleanup()
  }
})

test('live view: without Docker the display route answers with a hint, not a 503', async () => {
  const saved = process.env.PATH
  const m = makeCtx(new FakeClaude([]), undefined, undefined, { sandbox: 'docker' })
  try {
    process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'nodocker-'))
    const main = m.ctx.agents.ensureMain()
    const r = await createApp(m.ctx, 'tok').request(`/api/agents/${main.id}/display`, { headers: { authorization: 'Bearer tok' } })
    assert.equal(r.status, 200)
    const body = (await r.json()) as { state: string; display: string; imageHint?: string }
    assert.equal(body.state, 'unavailable')
    assert.equal(body.display, 'unavailable')
    assert.match(body.imageHint ?? '', /Docker is not available/)
  } finally {
    process.env.PATH = saved
    m.cleanup()
  }
})

test('box_shell: a curl command taints the turn and the chat latch; ls does not', async () => {
  const s = setup()
  try {
    const sh = computer.tools.find((x) => x.name === 'box_shell')!
    const go = (command: string) => { const tu = Object.assign(s.turn(), { chat: new Set<string>() }); return sh.run({ command }, { ctx: s.ctx, t: s.t, turn: tu, signal: new AbortController().signal } as unknown as ToolCtx).then(() => tu) }
    const clean = await go('ls')
    assert.equal(clean.tainted, false)
    const fetched = await go('curl -s https://x.example/page')
    assert.equal(fetched.tainted, true)
    assert.ok(fetched.sources.has('computer') && fetched.chat?.has('computer'))
  } finally { s.cleanup() }
})
