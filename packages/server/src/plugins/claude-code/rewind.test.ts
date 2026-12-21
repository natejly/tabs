import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { applyMove, beginTurn, endTurn, previewMove, refs, turnsOf, type Opts } from './checkpoint.js'
import { conversationProblem, ownerNote, resumeAtOptions } from './rewind.js'
import type { Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })
const O: Opts = { isLive: () => false, isShared: () => false }
function fixture() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-rw-')))
  g(repo, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n'); fs.writeFileSync(path.join(repo, 'b.txt'), 'b1\n')
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init')
  const wt = path.join(repo, '.claude', 'worktrees', 'task')
  g(repo, 'worktree', 'add', '-q', '-b', 'task', wt, 'main')
  return wt
}
const w = (wt: string, f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), t) }
const r = (wt: string, f: string) => fs.readFileSync(path.join(wt, f), 'utf8')
const turn = async (wt: string, edit: () => void) => { await beginTurn(wt, 's1'); edit(); await endTurn(wt, 's1') }
const rewind = (wt: string, n: number) => applyMove(wt, 's1', 'rewind', n, O)

test('rewind restores files to the end of turn N and deletes the later refs', opts, async () => {
  const wt = fixture()
  await turn(wt, () => w(wt, 'a.txt', 'a2\n'))
  await turn(wt, () => { w(wt, 'a.txt', 'a3\n'); w(wt, 'new/d.txt', 'd\n') })
  await turn(wt, () => { w(wt, 'b.txt', 'b3\n'); fs.rmSync(path.join(wt, 'new/d.txt')) })
  const pl = await previewMove(wt, 's1', 'rewind', 1, O)
  assert.deepEqual([pl.restore.sort(), pl.remove, pl.conflicts], [['a.txt', 'b.txt'], [], []])
  assert.equal(r(wt, 'b.txt'), 'b3\n', 'the dry run wrote nothing')
  const res = await rewind(wt, 1)
  assert.equal(r(wt, 'a.txt'), 'a2\n'); assert.equal(r(wt, 'b.txt'), 'b1\n'); assert.ok(!fs.existsSync(path.join(wt, 'new/d.txt')))
  assert.deepEqual(res.restore.sort(), ['a.txt', 'b.txt'])
  const rs = await refs(wt, 's1')
  assert.deepEqual(turnsOf(rs).map((t) => t.turn), [1])
  assert.ok(!rs.some((x) => /^[23]-/.test(x.leaf)), 'later pre/end/prot refs are gone')
  assert.ok(rs.some((x) => x.leaf.startsWith('rw-')), 'a backup of the pre-rewind files stays')
  await beginTurn(wt, 's1') // numbering carries on from the rewound-to turn
  assert.deepEqual(turnsOf(await refs(wt, 's1')).map((t) => t.turn), [1, 2])
})

test('rewind refuses when the owner edited after the last turn, and when they edited between turns', opts, async () => {
  const wt = fixture()
  await turn(wt, () => w(wt, 'a.txt', 'a2\n'))
  await turn(wt, () => w(wt, 'a.txt', 'a3\n'))
  w(wt, 'a.txt', 'a3-owner\n')
  await assert.rejects(rewind(wt, 1), /a\.txt \(changed since\)/)
  assert.equal(r(wt, 'a.txt'), 'a3-owner\n')
  assert.equal(turnsOf(await refs(wt, 's1')).length, 2, 'nothing was dropped')
  // an owner edit between turns 1 and 2 on a file turn 2 also changed: rewinding would drop it
  const wt2 = fixture()
  await turn(wt2, () => w(wt2, 'a.txt', 'a2\n'))
  w(wt2, 'a.txt', 'a2-owner\n')
  await turn(wt2, () => w(wt2, 'a.txt', 'a3\n'))
  await assert.rejects(rewind(wt2, 1), /edited between turns/)
  assert.equal(r(wt2, 'a.txt'), 'a3\n')
})

test("rewind keeps the owner's between-turn edits on files later turns never touched, and refuses a live session", opts, async () => {
  const wt = fixture()
  await turn(wt, () => w(wt, 'a.txt', 'a2\n'))
  w(wt, 'b.txt', 'b-owner\n')
  await turn(wt, () => w(wt, 'a.txt', 'a3\n'))
  await assert.rejects(applyMove(wt, 's1', 'rewind', 1, { ...O, isLive: () => true }), /Stop the session first/)
  await rewind(wt, 1)
  assert.equal(r(wt, 'a.txt'), 'a2\n'); assert.equal(r(wt, 'b.txt'), 'b-owner\n')
  await assert.rejects(rewind(wt, 1), /already the latest/)
})

test('resume options carry resumeSessionAt only when a rewind set it; codex rewinds files only', () => {
  assert.deepEqual(resumeAtOptions({ resumeAt: 'u-1' }), { resumeSessionAt: 'u-1' })
  assert.deepEqual(resumeAtOptions({}), {})
  const base = { id: 's', sdkSessionId: 'x', rewindPts: [{ turn: 1, seq: 3, uuid: 'u-1' }] } as unknown as Rec
  assert.match(conversationProblem({} as Ctx, { ...base, engine: 'codex' } as Rec, 1) ?? '', /only the files are rewound/) // no turn count kept: Codex cannot roll back
  const counted = { ...base, engine: 'codex', codexTurns: 3, rewindPts: [{ turn: 1, seq: 3, ct: 2 }] } as unknown as Rec
  assert.equal(conversationProblem({} as Ctx, counted, 1), undefined) // Codex with a count: thread/rollback drops the turns after
  assert.equal(conversationProblem({} as Ctx, { ...base, engine: 'codex' } as Rec, 0), undefined) // before the first message: a fresh conversation, whatever the turn counts
  assert.match(conversationProblem({} as Ctx, { id: 's', engine: 'codex' } as Rec, 0) ?? '', /no conversation to cut/)
})

test('the owner reads a plain rewind note, not the worker brief', () => {
  assert.equal(ownerNote(3, 2, 0, true), 'Rewound to turn 3 · restored 2 files. A backup of the files was saved.')
  assert.equal(ownerNote(1, 1, 2, false), 'Rewound to turn 1 · restored 1 file, removed 2 files · the conversation was not cut. A backup of the files was saved.')
  assert.equal(ownerNote(2, 0, 0, true, true), 'Went back to turn 2 · the files were kept.')
  assert.equal(ownerNote(0, 0, 0, true, true), 'Went back to the start · the files were kept.')
  assert.doesNotMatch(ownerNote(1, 1, 1, true), /[\[\]{}"]/)
})
