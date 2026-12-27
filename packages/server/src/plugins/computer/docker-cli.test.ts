import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { persist, prune, restore, wrap, type Cookie } from '../chromeimport/sealed.js'
import { diskFiles } from '../files/disk.js'
import { filesDir } from '../files/paths.js'
import { disk } from '../../uploads/blobs.js'
import { helperCall, MAX_NODES, parseSnapshot, SNAPSHOT_ARGS } from './a11y.js'
import { deliveredIn, deliverTool, MAX_FOLDER_FILES } from './deliver.js'
import { parseScan, scanScript } from './detect.js'
import { createDockerDisplay } from './docker-display.js'
import { boxName, COPY_FILE_MAX, createDockerBox, dockerCli } from './docker.js'
import { boxTools } from './tools.js'

/**
 * The box over the real command-line path: a stand-in `docker` program on PATH, so what the server does with a child process's
 * bytes is under test. A fake DockerFn returns its text whole and cannot show a cut.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fakedocker-'))
const home = path.join(root, 'home'), bin = path.join(root, 'bin'), canned = path.join(root, 'canned')
fs.mkdirSync(home); fs.mkdirSync(bin)
// `docker exec` runs the command here with /home/box, /home/chrome and HOME moved into the temp folder; `timeout` is dropped (macOS has none), and so is the shell a command that can be stopped starts under, but for the pid it writes. A `for p in` or scrot script and box-a11y answer with the canned file, when there is one.
fs.writeFileSync(path.join(bin, 'docker'), String.raw`#!/bin/sh
[ "$1" = inspect ] && { echo true; exit 0; }
[ "$1" = exec ] || exit 0
shift
while :; do case "$1" in -i) shift;; -u) shift 2;; *) break;; esac; done
shift
case "$*" in *box-provision*) echo isolated; exit 0;; *"for p in "*|*scrot*|*box-a11y*) [ -e "$FAKE_CANNED" ] && exec cat "$FAKE_CANNED";; esac
[ "$1" = timeout ] && shift 4
case "$4" in /tmp/bh-*.log) echo "$4 $$" >&2; set -- bash -lc "$6";; esac
n=$#
while [ "$n" -gt 0 ]; do a=$1; shift; case "$a" in /home/box*) a="$FAKE_HOME${"$"}{a#/home/box}";; */home/chrome/*) a=$(printf '%s' "$a" | sed "s#/home/chrome/#$FAKE_HOME/chrome/#g");; esac; set -- "$@" "$a"; n=$((n-1)); done
exec env HOME="$FAKE_HOME" "$@"
`, { mode: 0o755 })
const saved = process.env.PATH
Object.assign(process.env, { PATH: `${bin}${path.delimiter}${saved}`, FAKE_HOME: home, FAKE_CANNED: canned })
after(() => { process.env.PATH = saved; delete process.env.FAKE_HOME; delete process.env.FAKE_CANNED; fs.rmSync(root, { recursive: true, force: true }) })

function setup() {
  const box = createDockerBox('img', { lazyStart: true })
  const m = makeCtx(new FakeClaude([]), box)
  const main = m.ctx.agents.ensureMain()
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const c = { ctx: m.ctx, t, turn, authorizedBy: 'standing', signal: new AbortController().signal, toolUseId: 'tu1' } as unknown as ToolCtx
  const run = (name: string, i: Record<string, unknown>) => boxTools.find((x) => x.name === name)!.run(i, c)
  return { ...m, box, main, c, run }
}
/** A text of at least `bytes` whose lines mix 1, 2, 3 and 4 byte characters, so every place a stream can be split falls inside one sooner or later. */
const wide = (bytes: number): string => {
  const out: string[] = []
  for (let n = 0, size = 0; size < bytes; n++) { const l = `${n} caf\u00e9 \u65e5\u672c\u8a9e \u{1F9ED} ${'x'.repeat(n % 7)}`; out.push(l); size += Buffer.byteLength(l) + 1 }
  return `${out.join('\n')}\n`
}

for (const [kind, text] of [['plain', 'a line of plain text\n'.repeat(20_572)], ['multi-byte', wide(432_000)]] as const)
  test(`box_edit_file: editing a 432 KB ${kind} file changes the edited line and no other byte`, async () => {
    const s = setup()
    try {
      const file = path.join(home, 'big.txt'), before = `EDIT ME\n${text}`
      assert.ok(Buffer.byteLength(before) >= 432_000)
      fs.writeFileSync(file, before)
      assert.equal(await s.run('box_edit_file', { path: 'big.txt', old: 'EDIT ME', new: 'edit\u00e9d' }), 'Edited big.txt: 1 replacement')
      const now = fs.readFileSync(file)
      assert.equal(now.length, Buffer.byteLength(before))
      assert.ok(now.equals(Buffer.from(before.replace('EDIT ME', 'edit\u00e9d'))), 'every untouched byte is as it was')
      assert.deepEqual(fs.readdirSync(home), ['big.txt'], 'no temporary file is left')
    } finally { s.cleanup(); fs.rmSync(path.join(home, 'big.txt'), { force: true }) }
  })

test('box_read_file: line numbers past the output cap are the file\'s own', async () => {
  const s = setup()
  try {
    const text = wide(300_000), lines = text.split('\n')
    fs.writeFileSync(path.join(home, 'big.txt'), text)
    assert.ok(await s.box.readFile(s.main.id, 'big.txt') === text)
    assert.equal(await s.run('box_read_file', { path: 'big.txt', from: 5000, to: 5001 }), `lines 5000-5001 of ${lines.length}\n${lines[4999]}\n${lines[5000]}`)
  } finally { s.cleanup(); fs.rmSync(path.join(home, 'big.txt'), { force: true }) }
})

test('box_edit_file: a file over 5 MB is refused and left as it was; box_read_file still shows its start with the notice', async () => {
  const s = setup()
  try {
    const file = path.join(home, 'huge.txt'), before = Buffer.from(`FIRST\n${wide(5 * 1_048_576)}`)
    fs.writeFileSync(file, before)
    await assert.rejects(s.run('box_edit_file', { path: 'huge.txt', old: 'FIRST', new: 'second' }), /too large to edit safely/)
    assert.ok(fs.readFileSync(file).equals(before))
    const out = await s.box.readFile(s.main.id, 'huge.txt')
    assert.match(out.slice(-80), /\n\[truncated: only the first 5 MB of this file is shown\]$/)
    assert.ok(Buffer.byteLength(out) > 5 * 1_048_576)
  } finally { s.cleanup(); fs.rmSync(path.join(home, 'huge.txt'), { force: true }) }
})

test('box file reads: a failing read gives the program\'s own words, and Stop ends one that hangs', async () => {
  const s = setup()
  try {
    await assert.rejects(s.run('box_read_file', { path: 'gone.txt' }), /gone\.txt.*No such file/)
    await assert.rejects(s.run('box_edit_file', { path: 'gone.txt', old: 'a', new: 'b' }), /No such file/)
    assert.deepEqual(fs.readdirSync(home), [], 'a failed read writes nothing')
    execFileSync('mkfifo', [path.join(home, 'pipe')]) // a read of it never ends
    const ac = new AbortController(), since = Date.now()
    setTimeout(() => ac.abort(), 300)
    await assert.rejects(s.box.readFile(s.main.id, 'pipe', { signal: ac.signal }))
    assert.ok(Date.now() - since < 10_000)
  } finally { s.cleanup(); fs.rmSync(path.join(home, 'pipe'), { force: true }) }
})

test('box_write_file: input that stops half way does not replace the file', async () => {
  let script = ''
  const ok = { stdout: '', stderr: '', combined: '', code: 0 }
  const box = createDockerBox('img', { lazyStart: true, docker: async (a) => { const i = a.indexOf('sh', a.indexOf('timeout')); if (a.at(-1) === '/home/box/f.txt') script = a[i + 2]!; return { ...ok, stdout: a[0] === 'inspect' ? 'true' : '' } } })
  await box.writeFile('a1', 'f.txt', 'the whole \u00e9 text')
  const dir = fs.mkdtempSync(path.join(root, 'w-')), target = path.join(dir, 'f.txt')
  const write = (input: Buffer) => new Promise<{ code: number | null; err: string }>((res) => {
    const kid = spawn('sh', ['-c', script, 'sh', target], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    kid.stderr.on('data', (b) => (err += b))
    kid.on('close', (code) => res({ code, err }))
    kid.stdin.end(input)
  })
  fs.writeFileSync(target, 'old')
  const all = Buffer.from('the whole \u00e9 text')
  const cut = await write(all.subarray(0, 9)) // the docker client was killed: the box sees the end of its input, not an error
  assert.notEqual(cut.code, 0)
  assert.match(cut.err, /did not arrive whole.*was not changed/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'old')
  assert.equal((await write(all)).code, 0)
  assert.ok(fs.readFileSync(target).equals(all))
  assert.deepEqual(fs.readdirSync(dir), ['f.txt'])
})

test('a file read and written back with the reader\'s cut notice still on it is refused (a script never looks at the text)', async () => {
  const s = setup()
  try {
    const file = path.join(home, 'data.json'), before = wide(150_000)
    fs.writeFileSync(file, before)
    const read = String(await s.run('box_read_file', { path: 'data.json' }))
    await assert.rejects(s.run('box_write_file', { path: 'data.json', content: read.replace('0 caf', '0 tea') }), /cut copy.*box_edit_file/s)
    assert.equal(fs.readFileSync(file, 'utf8'), before)
    await s.run('box_write_file', { path: 'notes.md', content: 'The reader says "[cut: the file has 9 lines; read a part with from and to]" at the top.\n' })
    assert.ok(fs.existsSync(path.join(home, 'notes.md')), 'text that only mentions a notice is fine')
  } finally { s.cleanup(); for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f)) }
})

test('a part of a file that does not fit one read is an error, never a part with its middle missing under a header that says it is all there', async () => {
  const s = setup()
  try {
    const file = path.join(home, 'data.json'), before = wide(440_000), lines = before.split('\n')
    fs.writeFileSync(file, before)
    const e = await s.run('box_read_file', { path: 'data.json', from: 1, to: lines.length }).then(() => undefined, (x: Error) => x)
    assert.match(String(e), new RegExp(`lines 1-${lines.length} of ${lines.length} are \\d+ characters`))
    const to = Number(/from 1 to (\d+)/.exec(String(e))![1])
    assert.equal(await s.run('box_read_file', { path: 'data.json', from: 1, to }), `lines 1-${to} of ${lines.length}\n${lines.slice(0, to).join('\n')}`, 'the part it names fits')
    await assert.rejects(s.run('box_read_file', { path: 'data.json', from: 1, to: to + 1 }), /at most 100000/)
    await assert.rejects(s.run('box_read_file', { path: 'data.json', from: 9 }), /from 9 to \d+/, 'without `to` it is the rest of the file')
    // a part written back with its header still on it would replace the whole file
    const part = String(await s.run('box_read_file', { path: 'data.json', from: 1, to: 20 }))
    await assert.rejects(s.run('box_write_file', { path: 'data.json', content: part.replace('0 caf', '0 tea') }), /part of a file.*box_edit_file/s)
    await assert.rejects(s.run('box_write_file', { path: 'data.json', content: `${lines.slice(0, 20).join('\n')}\nERROR: box_read_file: ${e!.message}` }), /an error of box_read_file.*box_edit_file/s) // a script joined its parts without looking
    assert.equal(fs.readFileSync(file, 'utf8'), before)
    fs.writeFileSync(file, `short\n${'y'.repeat(100_001)}`)
    await assert.rejects(s.run('box_read_file', { path: 'data.json', from: 2, to: 2 }), /Line 2 alone.*shell/)
  } finally { s.cleanup(); for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f)) }
})

test('deliver: a folder with a listing over 100,000 characters is delivered whole', async () => {
  const s = setup()
  try {
    const dir = `/home/box/${'p'.repeat(90)}\u65e5\u672c`
    const names = Array.from({ length: 1500 }, (_, n) => `${dir}/${n}.txt`)
    fs.writeFileSync(canned, `\0${names.map((p) => `F${p}\0`).join('')}`)
    const seen: string[] = []
    s.box.copyOut = async (_a, p) => (seen.push(p), Buffer.from('x'))
    const r = await deliverTool.run({ paths: [dir], zip: true, name: 'all' }, s.c)
    assert.match(String(r), /^Delivered to the owner: all\.zip/)
    assert.deepEqual(seen, names)
  } finally { s.cleanup() }
})

test('deliver: a listing that did not finish, or is too long to keep, delivers nothing', async () => {
  const s = setup()
  const run = (r: { output: string; exitCode: number | null; cut?: true }) => {
    s.box.exec = async () => r
    s.box.copyOut = async () => Buffer.from('x')
    return deliverTool.run({ paths: ['/home/box/a', '/home/box/b'], zip: true }, s.c)
  }
  try {
    await assert.rejects(run({ output: 'F/home/box/a/1.txt\0\n[timed out after 30s]', exitCode: 124 }), /could not be listed/)
    await assert.rejects(run({ output: 'F/home/box/a/1.txt\0', exitCode: null }), /could not be listed/)
    await assert.rejects(run({ output: `F/home/box/a/1.txt\0`, exitCode: 0, cut: true }), new RegExp(`over ${MAX_FOLDER_FILES}`))
    assert.equal(diskFiles(s.ctx).list(s.main.id).length, 0)
  } finally { s.cleanup() }
})

/** The listing script itself, in a login shell. It needs GNU find and head, as in the box. */
const gnu = { skip: process.platform !== 'linux' && 'needs GNU find and head' }
function folder(s: ReturnType<typeof setup>) {
  fs.rmSync(canned, { force: true })
  const dir = fs.mkdtempSync('/tmp/fakedeliver-') // deliver takes /home/box and /tmp only
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(dir, f), f)
  const seen: string[] = []
  s.box.copyOut = async (_a, p) => (seen.push(path.relative(dir, p)), fs.readFileSync(p))
  return { dir, seen, run: () => deliverTool.run({ paths: [dir], zip: true, name: 'all' }, s.c) }
}
test('deliver: what a login shell prints before the list does not cost a file', gnu, async () => {
  const s = setup(), f = folder(s)
  try {
    fs.writeFileSync(path.join(home, '.profile'), '. "$HOME/.cargo/env"\nprintf "Loading the toolchain"\n')
    assert.match((await s.box.exec(s.main.id, 'echo ok')).output, /No such file[^]*Loading the toolchainok/, 'the profile does print')
    assert.match(String(await f.run()), /^Delivered to the owner: all\.zip/)
    assert.deepEqual(f.seen.sort(), ['a.txt', 'b.txt', 'c.txt'])
  } finally { s.cleanup(); fs.rmSync(f.dir, { recursive: true, force: true }); fs.rmSync(path.join(home, '.profile'), { force: true }) }
})

test('new files after a turn: what a login shell prints before the list does not cost a file', gnu, async () => {
  const s = setup()
  try {
    fs.writeFileSync(path.join(home, '.profile'), '. "$HOME/.cargo/env"\nprintf "Loading the toolchain"\n')
    for (const f of ['report.pdf', 'b.pdf']) fs.writeFileSync(path.join(home, f), f)
    const { output } = await s.box.exec(s.main.id, scanScript(60).replace('/home/box /tmp/outputs', `'${home}'`))
    assert.match(output, /No such file[^]*Loading the toolchain/, 'the profile does print')
    assert.deepEqual(parseScan(output).map((f) => path.basename(f.path)).sort(), ['b.pdf', 'report.pdf'])
  } finally { s.cleanup(); for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f)) }
})

test('deliver: a folder with a part that cannot be read is refused by name, and delivered once it can be', { skip: gnu.skip || (process.getuid?.() === 0 && 'root reads everything') }, async () => {
  const s = setup(), f = folder(s), shut = path.join(f.dir, 'shut')
  try {
    fs.mkdirSync(shut); fs.writeFileSync(path.join(shut, 'd.txt'), 'd'); fs.chmodSync(shut, 0)
    await assert.rejects(f.run(), (e: Error) => e.message.includes(f.dir) && /cannot be read.*nothing was delivered/.test(e.message))
    assert.deepEqual([f.seen, diskFiles(s.ctx).list(s.main.id).length], [[], 0])
    fs.chmodSync(shut, 0o700)
    await f.run()
    assert.deepEqual(f.seen.sort(), ['a.txt', 'b.txt', 'c.txt', 'shut/d.txt'])
  } finally { s.cleanup(); fs.chmodSync(shut, 0o700); fs.rmSync(f.dir, { recursive: true, force: true }) }
})

test('deliver: a file over the copy cap is put in the Bot folder by the box itself, and one that cannot be sent does not stop the rest', gnu, async () => {
  const s = setup(), f = folder(s), into = filesDir(s.ctx.cfg.dataRoot, { id: s.main.id, shared: false }), was = disk.free
  const exec = s.box.exec, big = path.join(f.dir, 'film.mov'), size = COPY_FILE_MAX + 1
  s.box.exec = (a, cmd, o) => exec(a, cmd.replaceAll('/home/box/files', into), o) // the mount
  const go = (...names: string[]) => deliverTool.run({ paths: names.map((n) => path.join(f.dir, n)) }, s.c)
  try {
    fs.mkdirSync(into, { recursive: true })
    fs.writeFileSync(big, 'start'); fs.truncateSync(big, size) // sparse
    assert.match(String(await go('a.txt', 'film.mov', 'c.txt')), /^Delivered to the owner: a\.txt \(5 B\), film\.mov \(100\.0 MB\), c\.txt \(5 B\)/)
    assert.deepEqual(f.seen, ['a.txt', 'c.txt'], 'the big one never went through memory')
    assert.deepEqual([fs.statSync(path.join(into, 'film.mov')).size, fs.statSync(big).size], [size, size])
    assert.ok(deliveredIn(s.c.turn).has(big), 'not offered again at the end of the turn')

    disk.free = () => 550 * 1_048_576
    const r = String(await go('film.mov', 'b.txt'))
    assert.match(r, /^Delivered to the owner: b\.txt/)
    assert.match(r, /Not delivered: film\.mov: .*disk/i)
    disk.free = was

    s.box.copyOut = async (_a, p) => { if (p.endsWith('a.txt')) throw new Error('it is gone'); return fs.readFileSync(p) }
    assert.match(String(await go('a.txt', 'c.txt')), /^Delivered to the owner: c\.txt[^]*Not delivered: a\.txt: it is gone/)
    assert.deepEqual(fs.readdirSync(into).filter((n) => n.endsWith('.part')), [])
  } finally { disk.free = was; s.cleanup(); fs.rmSync(f.dir, { recursive: true, force: true }) }
})

test('deliver: over the file limit is still said as that', gnu, async () => {
  const s = setup(), f = folder(s)
  try {
    for (let n = 0; n < MAX_FOLDER_FILES + 500; n++) fs.writeFileSync(path.join(f.dir, `${n}.txt`), '')
    await assert.rejects(f.run(), new RegExp(`over ${MAX_FOLDER_FILES}`))
  } finally { s.cleanup(); fs.rmSync(f.dir, { recursive: true, force: true }) }
})

test('imported logins: a sealed copy over 100,000 characters comes back whole, and the next save and a revoke keep the rest of it', async () => {
  const s = setup(), ok = wrap.ok
  wrap.ok = () => true // no Keychain under test
  let jar: Cookie[] = []
  const cdp = { send: async (m: string, p: { cookies?: Cookie[] }) => { if (m === 'Storage.setCookies') jar.push(...p.cookies!.map((c) => ({ ...c }))); return m === 'Storage.getCookies' ? { cookies: jar.map((c) => ({ ...c })) } : {} } } as never
  const make = (domain: string, n: number): Cookie[] => Array.from({ length: n }, (_, k) => ({ name: `c${k}`, value: `${k}-${'v'.repeat(250)}`, domain, path: '/', secure: true }))
  const count = (d: string) => jar.filter((c) => c.domain === d).length
  try {
    jar = [...make('a.com', 400), ...make('c.com', 2)]
    await persist(s.ctx, s.main.id, cdp, ['a.com', 'c.com'])
    assert.ok(fs.statSync(path.join(home, 'chrome/.boathouse/logins.sealed')).size > 150_000)
    jar = [] // the computer stopped and started
    assert.equal(await restore(s.ctx, s.main.id, cdp, ['a.com', 'c.com']), 402)
    assert.equal(jar[399]!.value, `399-${'v'.repeat(250)}`)
    jar = make('b.com', 3) // the browser has a new site only: the others are carried over
    await persist(s.ctx, s.main.id, cdp, ['a.com', 'b.com', 'c.com'])
    await prune(s.ctx, s.main.id, ['a.com', 'b.com'])
    jar = []
    await restore(s.ctx, s.main.id, cdp, ['a.com', 'b.com'])
    assert.deepEqual([count('a.com'), count('b.com'), count('c.com')], [400, 3, 0])
  } finally { wrap.ok = ok; s.cleanup(); fs.rmSync(path.join(home, 'chrome'), { recursive: true, force: true }) }
})

test('screenshot and zoom: a picture over 100,000 base64 characters arrives whole', async () => {
  const s = setup()
  try {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(180_000, 7), Buffer.from([0xff, 0xd9])]).toString('base64')
    const d = createDockerDisplay({ box: { ...s.box, exec: async () => ({ output: '', exitCode: 0 }) }, run: dockerCli, name: boxName })
    fs.writeFileSync(canned, `${jpeg}\nfeed\n`)
    assert.deepEqual(await d.screenshot(s.main.id, { pixels: true }), { jpegBase64: jpeg, width: 1280, height: 800, pixels: 'feed' })
    fs.writeFileSync(canned, jpeg)
    assert.equal((await d.zoom!(s.main.id, { x: 0, y: 0, width: 640, height: 400 })).jpegBase64, jpeg)
  } finally { s.cleanup() }
})

test('accessibility: a full tree of long names is over 100,000 characters and is still read', async () => {
  const s = setup()
  try {
    const nodes = Array.from({ length: MAX_NODES }, (_, n) => ({ id: `0/0.${n}`, role: 'push button', name: `${n} ${'caf\u00e9 '.repeat(35)}`, value: '', states: ['focusable'], rect: [1, 1, 10, 10], actions: ['click'] }))
    fs.writeFileSync(canned, JSON.stringify({ v: 1, windows: [{ id: '0/0', app: 'Files', title: 'Files', active: true, a11y: true, rect: [0, 0, 100, 100], nodes }], truncated: false }))
    const r = await helperCall(s.box, s.main.id, 'bot', SNAPSHOT_ARGS)
    assert.equal(r.kind, 'ok')
    assert.equal(parseSnapshot((r as { output: string }).output, 'bot')!.windows[0]!.nodes.length, MAX_NODES)
  } finally { s.cleanup() }
})

test('box_shell output is still capped at 100,000 characters, and says so', async () => {
  const s = setup()
  try {
    fs.writeFileSync(canned, 'y'.repeat(250_000))
    const r = await s.box.exec(s.main.id, 'for p in a; do cat; done')
    assert.match(r.output, /\n\.\.\.\[150000 chars truncated\]\.\.\.\n/)
    assert.equal(r.output.replace(/\n.*\n/, '').length, 100_000)
    assert.equal(r.cut, true)
  } finally { s.cleanup() }
})
