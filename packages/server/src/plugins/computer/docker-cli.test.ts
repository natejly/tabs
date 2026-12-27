import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { diskFiles } from '../files/disk.js'
import { helperCall, MAX_NODES, parseSnapshot, SNAPSHOT_ARGS } from './a11y.js'
import { deliverTool, MAX_FOLDER_FILES } from './deliver.js'
import { createDockerDisplay } from './docker-display.js'
import { boxName, createDockerBox, dockerCli } from './docker.js'
import { boxTools } from './tools.js'

/**
 * The box over the real command-line path: a stand-in `docker` program on PATH, so what the server does with a child process's
 * bytes is under test. A fake DockerFn returns its text whole and cannot show a cut.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fakedocker-'))
const home = path.join(root, 'home'), bin = path.join(root, 'bin'), canned = path.join(root, 'canned')
fs.mkdirSync(home); fs.mkdirSync(bin)
// `docker exec` runs the command here with /home/box moved into the temp folder; `timeout` is dropped (macOS has none). A `for p in` or scrot script and box-a11y answer with the canned file.
fs.writeFileSync(path.join(bin, 'docker'), String.raw`#!/bin/sh
[ "$1" = inspect ] && { echo true; exit 0; }
[ "$1" = exec ] || exit 0
shift
while :; do case "$1" in -i) shift;; -u) shift 2;; *) break;; esac; done
shift
case "$*" in *box-provision*) echo isolated; exit 0;; *"for p in "*|*scrot*|*box-a11y*) exec cat "$FAKE_CANNED";; esac
[ "$1" = timeout ] && shift 4
n=$#
while [ "$n" -gt 0 ]; do a=$1; shift; case "$a" in /home/box*) a="$FAKE_HOME${"$"}{a#/home/box}";; esac; set -- "$@" "$a"; n=$((n-1)); done
exec "$@"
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

test('deliver: a folder with a listing over 100,000 characters is delivered whole', async () => {
  const s = setup()
  try {
    const dir = `/home/box/${'p'.repeat(90)}\u65e5\u672c`
    const names = Array.from({ length: 1500 }, (_, n) => `${dir}/${n}.txt`)
    fs.writeFileSync(canned, names.map((p) => `F${p}\0`).join(''))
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
