import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { gitFiles } from './filesearch.js'
import { git, GitRefused } from './git.js'
import { cancelGrep, moreGrep, startGrep } from './grepjob.js'

const repo = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gj-'))
  execFileSync('git', ['init', '-q'], { cwd: d })
  fs.writeFileSync(path.join(d, 'a.ts'), 'Needle here\n'); fs.writeFileSync(path.join(d, 'b.ts'), 'nothing\n'); fs.writeFileSync(path.join(d, 'c.ts'), 'needles\n')
  fs.writeFileSync(path.join(d, '.gitignore'), 'skip.ts\n'); fs.writeFileSync(path.join(d, 'skip.ts'), 'needle\n')
  fs.symlinkSync('a.ts', path.join(d, 'link.ts'))
  return d
}

test('git grep fallback: fixed string, case and whole word, ignored files and links left out, no match is empty', async () => {
  const d = repo()
  try {
    assert.deepEqual([...(await gitFiles(d, 'needle', {}))!].sort(), ['a.ts', 'c.ts'])
    assert.deepEqual([...(await gitFiles(d, 'needle', { matchCase: true }))!], ['c.ts'])
    assert.deepEqual([...(await gitFiles(d, 'needle', { word: true }))!], ['a.ts'])
    assert.equal((await gitFiles(d, 'zzz', {}))!.size, 0)
    assert.equal(await gitFiles(d, 'a.*b', { regex: true }), null) // regex: not narrowed
    assert.equal(await gitFiles(d, 'café', {}), null)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('git grep shape: only the fixed safe form is allowed', async () => {
  const d = repo()
  try {
    const bad = [['grep', '-O', '-e', 'x'], ['grep', '--open-files-in-pager=sh', '-e', 'x'], ['grep', '--textconv', '-e', 'x'], ['grep', '--untracked', '--no-color', '-I', '-l', '-z', '-F', '-e', 'x', '--', '../etc'], ['grep', '--untracked', '--no-color', '-I', '-l', '-z', '-Fx', '-e', 'x', '--'], ['grep', '--untracked', '--no-color', '-I', '-l', '-z', '-F', '--open-files-in-pager', '-e', 'x', '--']]
    for (const a of bad) await assert.rejects(git(d, a), GitRefused)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('search job: first answer carries a job until done; more arrives by offset; an owner cannot read another job; cancel ends it', async () => {
  const d = repo()
  try {
    const first = await startGrep('s1', d, 'needle', {})
    let hits = [...first.hits], next = first.next, done = first.done
    for (let i = 0; i < 20 && !done; i++) { const r = await moreGrep('s1', first.job, next); if (!r) break; hits = hits.concat(r.hits); next = r.next; done = r.done }
    assert.ok(done)
    assert.deepEqual(hits.map((h) => h.path).sort(), ['a.ts', 'c.ts'])
    const again = await startGrep('s1', d, 'needle', {}, 5000)
    assert.equal(await moreGrep('s2', again.job, 0), null) // someone else's job
    assert.ok(await moreGrep('s1', again.job, 0, 0))
    cancelGrep('s1', again.job)
    assert.equal(await moreGrep('s1', again.job, 0, 0), null)
    await assert.rejects(startGrep('s1', d, '(', { regex: true }), /Invalid regular expression/)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
