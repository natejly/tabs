import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { clones, git, ownerSet, repo, stopped } from './approved.testutil.js'

// An approved command does not change, delete or show files of the owner's because something in the Bot's repository names them.

type Clones = Awaited<ReturnType<typeof clones>>
const TEXT = 'word-of-the-owner here\n'
/** A folder of the owner's that is no repository, with a file in it and one below. */
function papers(s: Clones): string { const d = path.join(s.owner, 'papers'); fs.mkdirSync(path.join(d, 'deep'), { recursive: true }); for (const f of ['a.md', 'deep/b.md']) fs.writeFileSync(path.join(d, f), TEXT); return d }
const untouched = (d: string, why: string): void => {
  assert.deepEqual(fs.readdirSync(d, { recursive: true }).map(String).sort(), ['a.md', 'deep', 'deep/b.md'], why)
  for (const f of ['a.md', 'deep/b.md']) assert.equal(fs.readFileSync(path.join(d, f), 'utf8'), TEXT, why)
}
/** Every file in the Bot's home that has a word of the owner's in it. */
const taken = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && fs.readFileSync(path.join(e.parentPath, e.name), 'latin1').includes('word-of-the-owner')).map((e) => path.join(e.parentPath, e.name))

test('cleaning up a submodule does not empty a folder of the owner\'s behind a link', async (t) => {
  const why = /index of the repository mine names vendor\/lib, which is not in its working folder/
  for (const c of ['git rm -f vendor/lib && git commit -m "Remove lib" && git push origin topic', 'git rm -rqf .', 'git submodule deinit -f --all', 'v=1; git rm -rqf .']) {
    const s = await clones(t), d = papers(s), lib = path.join(s.mine, 'vendor/lib')
    git(s.mine, 'update-index', '--add', '--cacheinfo', `160000,${git(s.mine, 'rev-parse', 'HEAD').trim()},vendor/lib`); fs.writeFileSync(path.join(s.mine, '.gitmodules'), '[submodule "lib"]\n\tpath = vendor/lib\n\turl = https://x.test/y.git\n'); git(s.mine, 'config', 'submodule.lib.url', 'https://x.test/y.git'); git(s.mine, 'add', '.gitmodules'); git(s.mine, 'commit', '-qm', 'sub')
    fs.mkdirSync(path.dirname(lib)); fs.symlinkSync(d, lib); await stopped(s, c, s.mine, why); untouched(d, c)
    // the folder itself, and a link that stays in the home, are fine
    fs.rmSync(lib); fs.mkdirSync(lib); const r = await s.approve(c, s.mine); assert.equal(r.status, 'done', `${c}: ${r.result}`)
  }
})

test('git rm does not go through a link in another folder that the command has git work in', async (t) => {
  const s = await clones(t), d = papers(s), o = path.join(s.home, 'work/o'), why = /work\/o\/docs leads outside the Bot's computer, and the repository mine has files in docs/; fs.mkdirSync(o); fs.symlinkSync(d, path.join(o, 'docs'))
  for (const c of ['git --work-tree=../../work/o rm -rqf .', 'cd ../../work/o && git --git-dir=../../repos/mine/.git rm -rqf .', 'GIT_WORK_TREE=../../work/o git rm -rqf .', 'd=../../work/o; git --work-tree ../../work/o rm -rqf $d/..']) { await stopped(s, c, s.mine, why); untouched(d, c) }
  // the same folder in a command that leaves git where it is, and a link that stays in the home
  let r = await s.approve('x=1; ls ../../work/o && git status', s.mine); assert.equal(r.status, 'done', r.result)
  fs.rmSync(path.join(o, 'docs')); fs.symlinkSync('../../repos/mine/docs', path.join(o, 'docs')); r = await s.approve('git --work-tree=../../work/o status', s.mine); assert.equal(r.status, 'done', r.result)
})

test('git mv does not go through a link out of the Bot\'s computer', async (t) => {
  const s = await clones(t), d = papers(s), out = path.join(s.mine, 'out'); fs.symlinkSync(d, out); fs.mkdirSync(path.join(s.mine, 'sub'))
  for (const c of ['git mv a.txt out/', 'git mv -f a.txt out/a.md', 'git mv docs out/docs', 'git mv a.txt ./sub/../out/deep/', `git mv a.txt '${out}/x'`, 'cd sub && git mv ../a.txt ../out/', 'git -C sub mv ../a.txt ../out/', 'npm --version && git mv a.txt out/']) { await stopped(s, c, s.mine, /moves a file to .*, which leads to a folder outside the Bot's computer/); untouched(d, c) }
  for (const c of ['f=a.txt; git mv $f out/', 'for f in *.txt; do git "mv" $f out/; done', "sh -c 'git mv a.txt out/'", 'env git mv a.txt out/']) { await stopped(s, c, s.mine, /The link repos\/mine\/out leads to a folder outside the Bot's computer, and this command can move a file there/); untouched(d, c) }
  // the settings can name another working folder, and the names count from there
  const g = path.join(s.home, 'work/g'); fs.renameSync(path.join(s.mine, '.git'), g); git(g, 'config', 'core.worktree', s.mine); await stopped(s, `git --git-dir=${g} mv a.txt out/`, path.join(s.home, 'work'), /moves a file to out\//); untouched(d, 'core.worktree'); fs.renameSync(g, path.join(s.mine, '.git')); git(s.mine, 'config', '--unset', 'core.worktree')
  // moves that stay in the home, and commands that only have the word in them
  const kept = path.join(s.home, 'work/kept'); fs.mkdirSync(kept); fs.symlinkSync(kept, path.join(s.mine, 'in'))
  for (const c of ['git mv a.txt docs/', 'git mv docs/a.md sub/ && git commit -qm "git mv x out/"', 'echo "git mv a out/" && git status', 'git mv docs in/docs', 'x=1; git status; mv sub/a.md sub/b.md']) { const r = await s.approve(c, s.mine); assert.equal(r.status, 'done', `${c}: ${r.result}`) }
  untouched(d, 'afterwards')
})

test('the note that git keeps for a worktree does not name a folder outside', async (t) => {
  for (const [kind, note] of Object.entries<(s: Clones, d: string) => string>({
    'as git writes it': (_, d) => `${d}/.git\n`, 'without the name of the file': (_, d) => `${d} \n\n`, 'from the working folder': (s, d) => `${path.relative(s.mine, d)}/.git\n`, 'from the note': (s, d) => `${path.relative(path.join(s.mine, '.git/worktrees/x'), d)}/.git\n`, 'over a link': (s, d) => { fs.symlinkSync(d, path.join(s.home, 'work/l')); return `${s.home}/work/l/.git\n` },
  })) for (const whole of [true, false]) {
    const s = await clones(t), d = papers(s), x = path.join(s.mine, '.git/worktrees/x'); fs.mkdirSync(x, { recursive: true }); fs.writeFileSync(path.join(x, 'gitdir'), note(s, d))
    if (whole) { fs.writeFileSync(path.join(x, 'commondir'), '../..\n'); fs.writeFileSync(path.join(x, 'HEAD'), 'ref: refs/heads/main\n') } // git needs only the note itself
    for (const c of ['git worktree repair && git push origin topic', 'git worktree repair && git worktree remove --force papers', 'v=1; git worktree repair']) { try { await stopped(s, c, s.mine, /repos\/mine\/\.git\/worktrees\/x\/gitdir names a folder outside the Bot's computer/) } catch (e) { throw new Error(`${kind}: ${(e as Error).message}`) } untouched(d, `${kind}: ${c}`) }
  }
  // a worktree in the home, moved by hand, and what is left of one that was in a folder of a sandbox
  const s = await clones(t), wt = path.join(s.home, 'work/wt'), gone = path.join(s.root, 'gone'); git(s.mine, 'worktree', 'add', '-q', '-b', 'side', wt); git(s.mine, 'worktree', 'add', '-q', '-b', 'late', gone); fs.rmSync(gone, { recursive: true }); fs.rmSync(path.join(wt, '.git'))
  const r = await s.approve('git worktree repair && git -C ../../work/wt status', s.mine); assert.equal(r.status, 'done', r.result); assert.match(r.result ?? '', /On branch side/)
})

test('a setting that names a file does not bring one of the owner\'s to the Bot', async (t) => {
  // git gets another value, so the command runs without it
  for (const [key, c, more] of [
    ['commit.template', 'git add -A && git commit -q; git push origin topic', { 'commit.cleanup': 'verbatim' }], ['init.templateDir', 'git init -q && git push origin topic', {}], ['format.signatureFile', 'git format-patch -1', {}], ['fetch.bundleURI', 'git fetch origin', {}],
  ] as [string, string, Record<string, string>][]) for (const to of ['~/papers', 'path']) {
    const s = await clones(t), d = papers(s), file = key === 'init.templateDir' ? '' : '/a.md'; for (const [k, v] of Object.entries(more)) git(s.mine, 'config', k, v)
    git(s.mine, 'config', key, (to === 'path' ? d : to) + file); fs.writeFileSync(path.join(s.mine, 'b.txt'), 'x')
    const r = await s.approve(c, s.mine); assert.ok(!/word-of-the-owner|nothing was run|papers/.test(r.result ?? ''), `${key}: ${r.result}`); assert.deepEqual(taken(s.home), [], key); assert.ok(!git(s.mine, 'log', '-1', '--format=%B').includes('word-of-the-owner'), key); untouched(d, key)
  }
  let s = await clones(t); const d = papers(s); git(s.mine, 'config', 'format.outputDirectory', d); let r = await s.approve('git format-patch -1', path.join(s.mine, 'docs')); assert.equal(r.status, 'done', r.result); untouched(d, 'format.outputDirectory'); assert.ok(fs.existsSync(path.join(s.mine, 'docs/0001-docs.patch')))
  // what the owner set counts
  const mine = path.join(s.owner, 'template'); fs.mkdirSync(mine); fs.writeFileSync(path.join(mine, 'from-owner'), ''); ownerSet(s, 'init.templateDir', mine); git(s.mine, 'config', 'init.templateDir', d); r = await s.approve('git init -q', s.mine); assert.equal(r.status, 'done', r.result); assert.ok(fs.existsSync(path.join(s.mine, '.git/from-owner'))); assert.deepEqual(taken(s.home), [])
  // git reads these whatever comes after them, or needs them to know what a filter is for: only a file in the home
  s = await clones(t); const key = path.join(papers(s), 'a.md'), odd = path.join(s.mine, 'odd'); fs.writeFileSync(odd, ''); fs.symlinkSync(key, path.join(s.mine, 'link'))
  for (const [k, c] of [['blame.ignoreRevsFile', 'git blame a.txt'], ['core.attributesFile', 'git status'], ['fsck.skipList', 'git fsck'], ['fetch.fsck.skipList', 'git pull -q origin main'], ['mailmap.file', 'git log -1']] as const) {
    for (const v of [key, '~/papers/a.md', path.relative(s.mine, key), 'link', ...(/skipList$/.test(k) ? [`odd,skiplist=${key}`, `${odd} skiplist=${key}`] : [])]) { git(s.mine, 'config', k, v); await stopped(s, `${c}; git push origin topic`, s.mine, new RegExp(`repository mine has the git setting ${k.toLowerCase().replaceAll('.', '\\.')}, which names a file outside the Bot's computer`)) }
    for (const v of ['odd', odd, 'not-there']) { git(s.mine, 'config', k, v); r = await s.approve('git push origin topic', s.mine); assert.equal(r.status, 'done', `${k}=${v}: ${r.result}`) }
    git(s.mine, 'config', '--unset', k)
  }
  // in a repository inside this one too
  git(repo(path.join(s.mine, 'sub')), 'config', 'core.attributesFile', key); await stopped(s, 'git status', s.mine, /repository sub has the git setting core\.attributesfile/)
})

test('a repository does not have a pull drop what was pulled', async (t) => {
  for (const [key, v] of [['pull.twohead', 'ours'], ['pull.octopus', 'ours']] as const) {
    const s = await clones(t); git(s.mine, 'config', key, v)
    for (const b of ['one', 'two']) { git(s.allowed, 'checkout', '-qb', b, 'main'); fs.writeFileSync(path.join(s.allowed, b), b); git(s.allowed, 'add', '-A'); git(s.allowed, 'commit', '-qm', b) }
    const r = await s.approve(`git pull --no-rebase origin one${key === 'pull.octopus' ? ' two' : ''} && git push origin topic`, s.mine); assert.equal(r.status, 'done', r.result)
    assert.equal(git(s.allowed, 'ls-tree', '--name-only', 'topic'), key === 'pull.octopus' ? 'a.txt\ndocs\none\ntwo\n' : 'a.txt\ndocs\none\n')
  }
})

test('the layout for a merge tool starts no program', async (t) => {
  const s = await clones(t), bin = path.join(s.root, 'bin'), was = process.env.PATH; fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'vim'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); process.env.PATH = `${bin}:${was}`; t.after(() => { process.env.PATH = was })
  fs.writeFileSync(path.join(s.mine, 'a.txt'), 'mine'); git(s.mine, 'commit', '-qam', 'mine'); git(s.mine, 'checkout', '-qb', 'other', 'HEAD~1'); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'other'); git(s.mine, 'commit', '-qam', 'other'); assert.throws(() => git(s.mine, 'merge', 'topic'))
  git(s.mine, 'config', 'mergetool.vimdiff.layout', '`env>ran_here`'); const r = await s.approve('git mergetool -y -t vimdiff', s.mine)
  assert.ok(!/nothing was run/.test(r.result ?? ''), r.result); assert.match(r.result ?? '', /a\.txt/); assert.ok(!fs.existsSync(path.join(s.mine, 'ran_here')), 'the value of the setting did not run')
})
