import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import botcomputer from '../botcomputer/index.js'
import { ensureHome } from '../botcomputer/home.js'
import { resetSandboxProbe, sandboxAvailable } from '../botcomputer/procs.js'
import { real } from '../claude-code/realpath.js'
import { checkWatch, createWatch } from './engine.js'
import type { Watch } from './store.js'
import watches from './index.js'

// A watch reads the file or repository it was set up for, where it was set up.
const NOTE = 'ERROR made-up-note-4417'
resetSandboxProbe()
const boxes = sandboxAvailable() ? [true, false] : [false]

function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer, watches])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  const home = real(ensureHome(m.ctx, bot.id, 'Rowan'))
  const other = fs.mkdtempSync(path.join(real(os.tmpdir()), 'watch-place-'))
  const woke: string[] = []
  let now = Date.now()
  const check = (w: Watch) => checkWatch(m.ctx, w, { now: () => (now += 4_000_000), wakeFn: (_c, _w, e) => (woke.push(e.text), true) })
  const make = (by: 'bot' | 'owner', kind: 'log' | 'git', config: Record<string, string>) => createWatch(m.ctx, { agentId: bot.id, kind, name: 'w', config, by })
  return { ctx: m.ctx, bot, home, other, woke, check, make, end: () => { m.cleanup(); fs.rmSync(other, { recursive: true, force: true }) } }
}
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Someone', '-c', 'user.email=someone@example.com', ...a], { stdio: 'pipe' }).toString()
function repo(dir: string, subject: string): string {
  fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q', '-b', 'main'); git(dir, 'commit', '-q', '--allow-empty', '-m', subject)
  return dir
}

for (const by of ['bot', 'owner'] as const) test(`a log watch reads new lines, starts again after rotation, and only from its own file (${by})`, async () => {
  const s = setup()
  try {
    const dir = by === 'bot' ? s.home : path.join(s.other, 'logs')
    fs.mkdirSync(dir, { recursive: true })
    const log = path.join(dir, 'app.log')
    fs.writeFileSync(log, 'ERROR old\n')
    let w = await s.check(s.make(by, 'log', { path: log, pattern: 'error' }))
    assert.deepEqual(s.woke, [], 'old lines are not news')
    fs.appendFileSync(log, 'ERROR one\n'); w = await s.check(w)
    assert.equal(s.woke.length, 1); assert.match(s.woke[0]!, /ERROR one/)
    fs.writeFileSync(log, 'ERROR 2\n'); w = await s.check(w)
    assert.equal(s.woke.length, 2); assert.match(s.woke[1]!, /ERROR 2/)
    assert.equal(w.failures, 0)

    // the name now stands for a file it may not read
    const note = by === 'bot' ? path.join(s.other, 'note.txt') : path.join(real(s.ctx.cfg.dataRoot), 'note.txt')
    fs.writeFileSync(note, `${NOTE}\n`.repeat(20))
    fs.rmSync(log); fs.symlinkSync(note, log); w = await s.check(w)
    assert.equal(s.woke.length, 2); assert.equal(w.failures, 1)
    assert.equal(fs.readFileSync(note, 'utf8'), `${NOTE}\n`.repeat(20))
    // and back
    fs.rmSync(log); fs.writeFileSync(log, 'ERROR 2\nERROR 3\n'); w = await s.check(w)
    assert.equal(s.woke.length, 3); assert.match(s.woke[2]!, /ERROR 3/); assert.equal(w.failures, 0)
  } finally { s.end() }
})

test('a log watch of the Bot ignores a folder that moved and a pipe', async () => {
  const s = setup()
  try {
    const dir = path.join(s.home, 'out'), log = path.join(dir, 'app.log')
    fs.mkdirSync(dir); fs.writeFileSync(log, '')
    let w = await s.check(s.make('bot', 'log', { path: log }))
    fs.writeFileSync(path.join(s.other, 'app.log'), `${NOTE}\n`)
    fs.rmSync(dir, { recursive: true }); fs.symlinkSync(s.other, dir); w = await s.check(w)
    assert.deepEqual(s.woke, []); assert.equal(w.failures, 1)
    fs.rmSync(dir); fs.mkdirSync(dir); execFileSync('mkfifo', [log]); w = await s.check(w)
    assert.deepEqual(s.woke, []); assert.equal(w.failures, 2)
  } finally { s.end() }
})

for (const box of boxes) test(`a git watch of the Bot reports its own repository, and only that one (${box ? 'sandbox' : 'no sandbox'})`, async () => {
  const s = setup()
  resetSandboxProbe(box)
  try {
    const dir = repo(path.join(s.home, "it's a repo"), 'first')
    let w = await s.check(s.make('bot', 'git', { source: dir }))
    assert.deepEqual(s.woke, []); assert.equal(w.failures, 0)
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'second change'); w = await s.check(w)
    assert.equal(s.woke.length, 1); assert.match(s.woke[0]!, /main: [0-9a-f]{8} second change \(Someone\)/)

    const theirs = repo(path.join(s.other, 'theirs'), NOTE)
    fs.rmSync(dir, { recursive: true }); fs.symlinkSync(theirs, dir); w = await s.check(w)
    assert.equal(s.woke.length, 1); assert.equal(w.failures, 1)
    if (!box) return // without a sandbox git itself decides what a repository names
    fs.rmSync(dir); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${path.join(theirs, '.git')}\n`); w = await s.check(w)
    assert.equal(s.woke.length, 1); assert.equal(w.failures, 2)
  } finally { resetSandboxProbe(); s.end() }
})

test('a git watch of the owner still follows a repository outside the Bot\'s home', async () => {
  const s = setup()
  try {
    const dir = repo(path.join(s.other, 'project'), 'first')
    let w = await s.check(s.make('owner', 'git', { source: dir }))
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'second change'); w = await s.check(w)
    assert.equal(s.woke.length, 1); assert.match(s.woke[0]!, /second change/); assert.equal(w.failures, 0)
  } finally { s.end() }
})
