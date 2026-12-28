import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { clones, filtered, git, identity, ownerSet, repo, setup, stopped } from './approved.testutil.js'

// What a git folder keeps besides settings: git believes it, and a Bot can write it. An approved command does not run with a list, a name or a place in there that git itself would not have made.

const PUSH = 'git add -A && git commit -qm next && git push origin topic'
type Clones = Awaited<ReturnType<typeof clones>>
/** A file of the owner's, outside every Bot's computer. */
function ownersFile(s: { owner: string }, name = '.ssh/id_made_up'): string { const f = path.join(s.owner, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'of the owner\n'); return f }
/** Gives an entry of an index another path of the same length, as a script can. */
function rename(index: string, from: string, to: string): void {
  assert.equal(from.length, to.length); const b = fs.readFileSync(index).subarray(0, -20), at = b.indexOf(from); assert.ok(at > 0); b.write(to, at, 'latin1')
  fs.writeFileSync(index, Buffer.concat([b, createHash('sha1').update(b).digest()]))
}
/** The index of `dir` now names `to`, with `text` in it. */
function track(dir: string, to: string, text = 'planted\n'): void {
  const from = `${'X'.repeat(Math.max(to.lastIndexOf('/'), 1))}${to.slice(Math.max(to.lastIndexOf('/'), 1))}`, at = path.join(dir, from)
  fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); git(dir, 'add', '-f', '--', from); fs.rmSync(path.join(dir, from.split('/')[0]!), { recursive: true }); rename(path.join(dir, '.git/index'), from, to)
}
const pushed = (s: Clones): string => git(s.allowed, 'branch', '--list', 'topic')

test('an index that names a file outside the working folder stops an approved command', async (t) => {
  for (const c of [PUSH, 'git add . && git commit -qm next && git push origin topic', 'git commit -qam next && git push origin topic', 'git restore .', 'git checkout -- .', 'git rm -rqf .', 'v=1; git add -A', 'git status']) {
    const s = await clones(t), key = ownersFile(s), named = path.relative(s.mine, key); track(s.mine, named)
    await stopped(s, c, s.mine, /The index of the repository mine names \.\.\/.*id_made_up, which is not in its working folder/)
    assert.deepEqual([pushed(s), fs.readFileSync(key, 'utf8')], ['', 'of the owner\n'], c)
  }
  // the settings, by any name of the folder they are in, and names that lead somewhere else
  const s = await clones(t), index = path.join(s.mine, '.git/index'), was = fs.readFileSync(index)
  for (const to of ['.git/config', '.GIT/config', 'docs/.git/config', 'git~1/config', '.git./config', '/etc/made-up', 'docs/../a.txt', './a.txt', 'docs//a.txt', '.g\u200cit/config']) {
    const bytes = Buffer.from(to).toString('latin1'); track(s.mine, bytes); await stopped(s, 'git checkout -- . && git add -A', s.mine, /which is not in its working folder/); fs.writeFileSync(index, was)
  }
  // in a repository inside this one, and in a worktree, which has an index of its own
  const sub = repo(path.join(s.mine, 'sub')); track(sub, '.git/config'); await stopped(s, 'git status', s.mine, /index of the repository sub names/); fs.rmSync(sub, { recursive: true })
  const wt = path.join(s.home, 'work/wt'), of = path.join(s.mine, '.git/worktrees/wt/index'); git(s.mine, 'worktree', 'add', '-q', '-b', 'side', wt); fs.mkdirSync(path.join(wt, 'Xgit')); fs.writeFileSync(path.join(wt, 'Xgit/config'), 'x'); git(wt, 'add', '-A'); fs.rmSync(path.join(wt, 'Xgit'), { recursive: true }); rename(of, 'Xgit/config', '.git/config')
  await stopped(s, 'git status', wt, /index of the repository wt names \.git\/config/); fs.rmSync(wt, { recursive: true }); git(s.mine, 'worktree', 'prune')
  fs.writeFileSync(index, 'not one'); await stopped(s, 'git status', s.mine, /list of files in the repository mine could not be read/); fs.writeFileSync(index, was)
  // names that only look odd are fine
  for (const f of ['..a', 'a..b/c', '.gitignore', '.github/x.yml', 'git~10', '.git-keep', 'x/.gitkeep', 'back\\slash']) { fs.mkdirSync(path.dirname(path.join(s.mine, f)), { recursive: true }); fs.writeFileSync(path.join(s.mine, f), 'x') }
  const r = await s.approve(PUSH, s.mine); assert.equal(r.status, 'done', r.result); assert.match(git(s.allowed, 'ls-tree', '-r', '--name-only', 'topic'), /^\.\.a\n\.git-keep\n/)
})

test('looking at an index starts no program', async (t) => {
  const s = setup(t); identity(s); git(s.app, 'config', 'core.fsmonitor', s.program('monitor', "printf '1\\0/\\0'")); git(s.app, 'config', 'core.fsmonitorHookVersion', '2'); fs.writeFileSync(path.join(s.app, 'a.txt'), 'x')
  git(s.app, 'add', '-A'); git(s.app, 'status'); assert.ok(s.ran().length, 'it runs for the repository itself'); git(s.app, 'ls-files'); assert.ok(s.ran().length, 'also for a list of the files')
  const r = await s.approve('git status'); assert.equal(r.status, 'done', r.result); assert.deepEqual(s.ran(), [])
})

test('git rm does not go through a link out of the Bot\'s computer', async (t) => {
  const s = await clones(t), docs = path.join(s.mine, 'docs'), out = path.join(s.owner, 'papers'), inside = path.join(s.home, 'work/docs')
  ownersFile(s, 'papers/a.md'); fs.rmSync(docs, { recursive: true }); fs.symlinkSync(out, docs)
  for (const c of ['git rm -rqf .', 'git rm -q docs/a.md && git commit -qm x', 'v=1; git rm -rqf .']) { await stopped(s, c, s.mine, /index of the repository mine names docs, which is not in its working folder/); assert.ok(fs.existsSync(path.join(out, 'a.md')), c) }
  // the same over a second link
  fs.rmSync(docs); fs.mkdirSync(path.join(docs, 'deep'), { recursive: true }); fs.writeFileSync(path.join(docs, 'deep/a.md'), 'x'); git(s.mine, 'add', '-A'); fs.rmSync(docs, { recursive: true }); fs.mkdirSync(inside); fs.symlinkSync(out, path.join(inside, 'deep')); fs.symlinkSync(inside, docs)
  await stopped(s, 'git rm -rqf .', s.mine, /names docs\/deep,/); assert.ok(fs.existsSync(path.join(out, 'a.md')))
  // a link that stays in the home, and one out of it that no tracked file is behind
  fs.rmSync(path.join(inside, 'deep')); fs.symlinkSync(out, path.join(s.mine, 'papers')); const r = await s.approve(PUSH, s.mine); assert.equal(r.status, 'done', r.result); assert.match(git(s.allowed, 'ls-tree', 'topic'), /120000 blob \w+\tdocs\n120000 blob \w+\tpapers\n/)
})

test('git\'s own files are not where a pull or a checkout writes', async (t) => {
  const filter = (s: Clones): string => `[filter "x"]\n\tclean = ${s.program('late', 'cat')}\n`, why = /has git read its own files from a working folder, where a pull or a checkout can change them/
  const kinds: Record<string, (s: Clones) => string> = {
    'the settings are a link to a tracked file': (s) => { const cfg = path.join(s.mine, 'cfg'), was = fs.readFileSync(path.join(s.mine, '.git/config'), 'utf8'); fs.writeFileSync(cfg, was + filter(s)); git(s.mine, 'add', '-A'); fs.writeFileSync(cfg, was); fs.rmSync(path.join(s.mine, '.git/config')); fs.symlinkSync('../cfg', path.join(s.mine, '.git/config')); return 'git checkout -- .' },
    'over a link that is tracked': (s) => { const w = path.join(s.home, 'work'), was = fs.readFileSync(path.join(s.mine, '.git/config'), 'utf8'); for (const [d, text] of [['one', was], ['two', was + filter(s)]]) { fs.mkdirSync(path.join(w, d!)); fs.writeFileSync(path.join(w, d!, 'config'), text!) }
      const l = path.join(s.mine, 'l'); fs.symlinkSync('../../work/two', l); git(s.mine, 'add', '-A'); fs.rmSync(l); fs.symlinkSync('../../work/one', l); fs.symlinkSync('../repos/mine/l/config', path.join(w, 'over')); fs.rmSync(path.join(s.mine, '.git/config')); fs.symlinkSync(path.join(w, 'over'), path.join(s.mine, '.git/config')); return 'git checkout -- .' },
    'a name with a backslash in it': (s) => { const d = path.join(s.mine, 'l\\..\\..\\.git'), was = fs.readFileSync(path.join(s.mine, '.git/config'), 'utf8'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'config'), was + filter(s)); git(s.mine, '-c', 'core.protectNTFS=false', 'add', '-A'); fs.writeFileSync(path.join(d, 'config'), was); fs.rmSync(path.join(s.mine, '.git/config')); fs.symlinkSync('../l\\..\\..\\.git/config', path.join(s.mine, '.git/config')); return 'git checkout -- .' },
    'the git folder is a tracked folder': (s) => { const g = path.join(s.mine, 'g'), cfg = path.join(g, 'config'); fs.renameSync(path.join(s.mine, '.git'), g); fs.writeFileSync(path.join(s.mine, '.git'), 'gitdir: g\n'); const was = fs.readFileSync(cfg, 'utf8'); fs.writeFileSync(cfg, was + filter(s)); git(s.mine, 'add', 'g/config'); fs.writeFileSync(cfg, was); return 'git checkout -- .' },
    'the same by a link': (s) => { const g = path.join(s.mine, 'g'), cfg = path.join(g, 'config'); fs.renameSync(path.join(s.mine, '.git'), g); fs.symlinkSync('g', path.join(s.mine, '.git')); const was = fs.readFileSync(cfg, 'utf8'); fs.writeFileSync(cfg, was + filter(s)); git(s.mine, 'add', 'g/config'); fs.writeFileSync(cfg, was); return 'git checkout -- .' },
    'the checkout makes the git folder': (s) => {
      const x = repo(path.join(s.mine, 'x')), g = path.join(s.mine, 'g'); git(s.mine, 'checkout', '-qb', 'next'); filtered(s, x, 'late'); fs.rmSync(path.join(x, '.git/hooks'), { recursive: true, force: true }); for (const d of ['refs/tags', 'refs', 'objects']) fs.writeFileSync(path.join(x, '.git', d, 'keep'), ''); fs.renameSync(path.join(x, '.git'), g); fs.writeFileSync(path.join(x, '.git'), 'gitdir: ../g\n')
      git(s.mine, 'add', 'x', 'g'); git(s.mine, 'commit', '-qm', 'next'); s.ran(); git(s.mine, 'checkout', '-q', 'topic'); fs.rmSync(g, { recursive: true, force: true }); return 'git checkout -q next'
    },
    'its settings name the folder around it': (s) => { const g = path.join(s.home, 'work/g'); git(s.home, 'init', '-q', '--bare', g); git(g, 'config', 'core.bare', 'false'); git(g, 'config', 'core.worktree', '..'); return `git --git-dir=${g} checkout -- .` },
  }
  for (const [kind, make] of Object.entries(kinds)) {
    const s = await clones(t); fs.writeFileSync(path.join(s.mine, '.gitattributes'), 'a.txt filter=x\n'); git(s.mine, 'add', '-A'); git(s.mine, 'commit', '-qm', 'attributes')
    const first = make(s); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'changed'); s.ran()
    try { await stopped(s, `${first} && git add -A && git status`, s.mine, why) } catch (e) { throw new Error(`${kind}: ${(e as Error).message}`) }
  }
  // another repository that works in this one's git folder
  let s = await clones(t); const other = repo(path.join(s.home, 'work/other')); git(other, 'config', 'core.worktree', path.join(s.mine, '.git')); await stopped(s, 'cd ../../work/other && git checkout -- . ; cd ../../repos/mine; git add -A', s.mine, /repository other works in a git folder/)
  s = await clones(t); fs.writeFileSync(path.join(s.mine, '.git/.git'), `gitdir: ${path.join(repo(path.join(s.home, 'work/other')), '.git')}\n`); await stopped(s, 'git status', s.mine, /repos\/mine\/\.git is a working folder in a git folder/)
})

test('a git folder that is reached over another working folder has the whole home checked', async (t) => {
  // `git reset --hard` puts a tracked link in the place of a folder, whatever is in that folder
  const s = await clones(t), good = repo(path.join(s.mine, 'vendor/lib')), bad = repo(path.join(s.home, 'work/evil/lib')), x = path.join(s.mine, 'x')
  fs.mkdirSync(x); fs.writeFileSync(path.join(x, 'a.txt'), 'one'); fs.writeFileSync(path.join(x, '.git'), 'gitdir: ../vendor/lib/.git\n'); git(s.mine, 'add', 'x'); fs.renameSync(path.join(s.mine, 'vendor'), path.join(s.home, 'work/aside')); fs.symlinkSync('../../work/evil', path.join(s.mine, 'vendor')); git(s.mine, 'add', 'vendor'); git(s.mine, 'commit', '-qm', 'next')
  fs.rmSync(path.join(s.mine, 'vendor')); fs.renameSync(path.join(s.home, 'work/aside'), path.join(s.mine, 'vendor')); assert.ok(fs.existsSync(path.join(good, '.git')))
  git(bad, 'config', 'filter.x.clean', s.program('late', 'cat')); fs.writeFileSync(path.join(x, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(x, 'a.txt'), 'two')
  const r = await s.approve('git reset -q --hard && git status --porcelain', s.mine); assert.equal(r.status, 'done', r.result); assert.match(r.result ?? '', /x/); assert.deepEqual([fs.lstatSync(path.join(s.mine, 'vendor')).isSymbolicLink(), s.ran()], [true, []])
})

test('the usual places for git\'s own files are fine', async (t) => {
  const s = await clones(t), from = repo(path.join(s.home, 'work/from')), add = (dir: string) => git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', from, 'sub')
  fs.mkdirSync(path.join(s.mine, 'scripts')); fs.writeFileSync(path.join(s.mine, 'scripts/check'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); fs.writeFileSync(path.join(s.mine, 'ignored'), '*.log\n')
  fs.mkdirSync(path.join(s.mine, '.git/hooks'), { recursive: true }); fs.symlinkSync('../../scripts/check', path.join(s.mine, '.git/hooks/pre-commit')); fs.rmSync(path.join(s.mine, '.git/info/exclude'), { force: true }); fs.mkdirSync(path.join(s.mine, '.git/info'), { recursive: true }); fs.symlinkSync('../../ignored', path.join(s.mine, '.git/info/exclude'))
  add(s.mine); const wt = path.join(s.mine, '.claude/worktrees/one'); git(s.mine, 'worktree', 'add', '-q', '-b', 'one', wt); fs.appendFileSync(path.join(s.mine, 'ignored'), '.claude\nlib\n')
  let r = await s.approve(PUSH, s.mine); assert.equal(r.status, 'done', r.result)
  fs.writeFileSync(path.join(wt, 'b.txt'), 'x'); r = await s.approve('git add -A && git commit -qm one && git push origin one', wt); assert.equal(r.status, 'done', r.result)
  const lib = repo(path.join(s.mine, 'lib')); add(lib); git(lib, 'commit', '-qm', 'sub'); fs.writeFileSync(path.join(lib, 'a.txt'), 'x'); r = await s.approve('git add -A && git commit -qm two', lib); assert.equal(r.status, 'done', r.result) // a submodule in a repository inside another one
})

test('git goes on only with a way to merge of its own', async (t) => {
  const planted = (s: Clones): void => { fs.mkdirSync(path.join(s.mine, 'git-merge-..')); fs.copyFileSync(s.program('strategy'), path.join(s.mine, 'x')); fs.chmodSync(path.join(s.mine, 'x'), 0o755) }
  /** `topic` and `base` each changed the same line, and `base` has one commit more. */
  const both = async (): Promise<Clones> => {
    const s = await clones(t), text = (v: string): void => { fs.writeFileSync(path.join(s.mine, 'a.txt'), v); git(s.mine, 'commit', '-qam', v) }
    text('mine'); git(s.mine, 'checkout', '-qb', 'base', 'HEAD~2'); text('other'); fs.writeFileSync(path.join(s.mine, 'b.txt'), 'b'); git(s.mine, 'add', '-A'); git(s.mine, 'commit', '-qm', 'more'); git(s.mine, 'checkout', '-q', 'topic'); return s
  }
  const why = (f: string): RegExp => new RegExp(`repository mine has the file ${f}, which names a way to merge that is not git's own`)
  let s = await both(); assert.throws(() => git(s.mine, 'rebase', 'base')); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'both'); planted(s)
  fs.appendFileSync(path.join(s.mine, '.git/rebase-merge/git-rebase-todo'), `pick ${git(s.mine, 'rev-parse', 'topic').trim()} again\n`); const name = path.join(s.mine, '.git/rebase-merge/strategy')
  for (const v of ['../../x\n', '../../x', 'ort\n../../x', 'mine\n']) { fs.writeFileSync(name, v); for (const c of ['git add -A && git rebase --continue && git push --force-with-lease origin topic', 'v=1; git add -A; git rebase --continue']) await stopped(s, c, s.mine, why('rebase-merge/strategy')) }
  assert.equal((await s.approve('git status', s.mine)).status, 'done') // it does not go on
  fs.rmSync(path.join(s.mine, 'x')); fs.rmdirSync(path.join(s.mine, 'git-merge-..')); fs.writeFileSync(name, 'ort\n'); let r = await s.approve('git add -A && git rebase --skip', s.mine); assert.ok(!/nothing was run/.test(r.result ?? ''), r.result)
  // a cherry-pick and a revert keep it in another file
  for (const [go, ...commits] of [['cherry-pick', 'base~1', 'base'], ['revert', 'HEAD~1', 'HEAD~2']] as const) {
    s = await both(); if (go === 'revert') { fs.writeFileSync(path.join(s.mine, 'a.txt'), 'last'); git(s.mine, 'commit', '-qam', 'last') }
    assert.throws(() => git(s.mine, go, ...commits)); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'both'); planted(s); const opts = path.join(s.mine, '.git/sequencer/opts'), c = `git add a.txt && git ${go} --continue && git push origin topic`, was = fs.existsSync(opts) ? fs.readFileSync(opts, 'utf8') : ''
    for (const v of ['[options]\n\tstrategy = ../../x\n', '[Options] Strategy=../../x\n', '[options]\nstrategy = "../../x"', '[options]\nstrategy = \\\n../../x\n', '[options]\nstrategy = ort\u2028../../x\n', '[options]\nstrategy = ort\n[options]\nstrategy = ../../x\n']) { fs.writeFileSync(opts, was + v); await stopped(s, c, s.mine, why('sequencer/opts')) }
    fs.writeFileSync(opts, `${was}[options]\n\tstrategy = ort\n\tstrategy-option = theirs\n`); r = await s.approve(c, s.mine); assert.ok(!/nothing was run/.test(r.result ?? ''), r.result); assert.deepEqual(s.ran(), [])
  }
})

test('a record of earlier conflicts does not bring the owner\'s files to the Bot', async (t) => {
  const s = await clones(t), key = ownersFile(s), id = 'a'.repeat(40), kept = path.join(s.mine, `.git/rr-cache/${id}`); fs.symlinkSync(key, path.join(s.mine, 'notes')); fs.mkdirSync(kept, { recursive: true }); fs.writeFileSync(path.join(kept, 'preimage'), '')
  for (const owners of [false, true]) for (const to of [path.relative(s.mine, key), 'notes']) {
    if (owners) ownerSet(s, 'rerere.enabled', 'true')
    fs.writeFileSync(path.join(s.mine, '.git/MERGE_RR'), `${id}\t${to}\0`); git(s.mine, 'config', 'rerere.enabled', 'true')
    const r = await s.approve('git commit -q --allow-empty -m next && git push origin topic', s.mine); assert.equal(r.status, 'done', r.result); assert.deepEqual(fs.readdirSync(kept), ['preimage'], to)
  }
})

test('a folder outside that is in a git repository can be copied from and deleted in', async (t) => {
  const s = await clones(t), code = repo(path.join(s.root, 'code')); for (const d of ['docs', 'dist']) { fs.mkdirSync(path.join(code, d)); fs.writeFileSync(path.join(code, d, 'x.md'), 'x') }
  for (const c of [`cp -r ${code}/docs work/docs`, `mv ${code}/docs/x.md work/one.md`, `rm -rf ${code}/dist`, `ls ${code} | wc -l`]) { const r = await s.approve(c, s.home); assert.equal(r.status, 'done', `${c}: ${r.result}`) }
  assert.deepEqual([fs.existsSync(path.join(s.home, 'work/docs/x.md')), fs.existsSync(path.join(s.home, 'work/one.md')), fs.existsSync(path.join(code, 'dist'))], [true, true, false])
  // git itself still does not go there
  for (const c of [`cd ${code} && git status`, `git -C ${code} status`, `git --git-dir=${code}/.git log`, `git --git-dir ${code}/.git log`, `git --work-tree=${code} status`, `git -c core.worktree=${code} status`, `sh -c 'git status' ${code}`, `env git -C ${code} status`, `GIT_DIR=${code}/.git git log`, `for d in ${code}; do cd $d && git status; done`, `if cd ${code}; then git status; fi`]) await stopped(s, c, s.home, /is in a git repository outside the Bot's computer/)
})

test('a file in the git folder that stands for a branch stops a command that is not plain', async (t) => {
  const s = await clones(t), g = path.join(s.mine, '.git'); git(s.mine, 'checkout', '-q', 'main'); git(s.mine, 'commit', '-q', '--allow-empty', '-m', 'on main'); git(s.mine, 'checkout', '-q', 'topic'); git(s.allowed, 'checkout', '-q', '--detach'); const main = git(s.allowed, 'rev-parse', 'main')
  // a stand-in for ssh, which reaches the allowed repository
  const ssh = path.join(s.root, 'ssh'); fs.writeFileSync(ssh, '#!/bin/sh\nshift\nexec sh -c "$*"\n', { mode: 0o755 }); ownerSet(s, 'core.sshCommand', ssh); ownerSet(s, 'ssh.variant', 'simple'); git(s.mine, 'remote', 'set-url', 'origin', `ssh://host${s.allowed}`)
  const put = (name: string, text: string) => (): void => { fs.mkdirSync(path.dirname(path.join(g, name)), { recursive: true }); fs.writeFileSync(path.join(g, name), text) }
  for (const [name, make] of [['odd', put('odd', 'ref: refs/heads/main\n')], ['topic', put('topic', 'ref:refs/heads/main')], ['far', put('far', `ref: ${' '.repeat(9000)}refs/heads/main\n`)], ['head', put('head', 'ref: worktrees/main/HEAD\n')], ['fix/odd', put('fix/odd', 'ref: refs/heads/main\n')], ['info/odd', put('info/odd', 'ref: refs/heads/main\n')], ['ab'.repeat(19), put('ab'.repeat(19), 'ref: refs/heads/main\n')], ['link', () => { fs.mkdirSync(path.join(g, 'refs/heads'), { recursive: true }); fs.symlinkSync('refs/heads/main', path.join(g, 'link')) }]] as [string, () => void][]) {
    make(); for (const c of [`npm --version > /dev/null; git push origin ${name}`, `b=${name}; git push origin $b`]) await stopped(s, c, s.mine, new RegExp(`\\.git/${name} stands for the branch`)); fs.rmSync(path.join(g, name)); assert.equal(git(s.allowed, 'rev-parse', 'main'), main)
  }
  // a worktree has a HEAD of its own, and a commit message can begin like that
  git(s.mine, 'worktree', 'add', '-q', '-b', 'side', path.join(s.home, 'work/wt')); fs.writeFileSync(path.join(g, 'COMMIT_EDITMSG'), 'ref: shorter names\n'); git(s.mine, 'remote', 'set-head', 'origin', 'main')
  const r = await s.approve('b=topic; git push origin $b', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(git(s.allowed, 'rev-parse', 'topic', 'main'), `${git(s.mine, 'rev-parse', 'topic')}${main}`)
})

test('the objects of a repository outside are not part of one in the home', async (t) => {
  const s = await clones(t), theirs = repo(path.join(s.owner, 'private'), 'of the owner'), list = path.join(s.mine, '.git/objects/info/alternates'), why = /objects\/info\/alternates names objects outside the Bot's computer/, objects = path.join(theirs, '.git/objects')
  fs.mkdirSync(path.dirname(list), { recursive: true }); const other = path.join(s.home, 'work/objects'); fs.mkdirSync(path.join(other, 'info'), { recursive: true }); fs.writeFileSync(path.join(other, 'info/alternates'), `${objects}\n`)
  for (const v of [`${objects}\n`, `# a note\n${path.relative(path.join(s.mine, '.git/objects'), objects)}`, `"${objects}"\n`, `${other}\n`]) { fs.writeFileSync(list, v); await stopped(s, 'git push origin topic', s.mine, why) }
  // another repository in the home, and one that the owner allowed
  for (const d of [repo(path.join(s.home, 'work/more')), s.allowed]) { fs.writeFileSync(list, `${d}/.git/objects\n`); const r = await s.approve('git push origin topic', s.mine); assert.equal(r.status, 'done', r.result) }
})

/** A repository that git can clone over http, as files. */
async function overHttp(t: TestContext, dir: string): Promise<string> {
  git(repo(dir), 'update-server-info')
  const srv = http.createServer((q, r) => { fs.readFile(path.join(dir, '.git', new URL(q.url!, 'http://x').pathname.replace('/lib.git', '')), (e, b) => { r.writeHead(e ? 404 : 200); r.end(b) }) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close())
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}/lib.git`
}
test('after a submodule was removed, git and every other command go on', async (t) => {
  const s = await clones(t), url = await overHttp(t, path.join(s.root, 'lib')), left = path.join(s.mine, '.git/modules/vendor/lib')
  const go = async (c: string, cwd = s.mine): Promise<string> => { const r = await s.approve(c, cwd); assert.equal(r.status, 'done', `${c}: ${r.result}`); return r.result ?? '' }
  await go(`git submodule add ${url} vendor/lib`); await go('git commit -qm "Add lib"'); assert.ok(fs.existsSync(path.join(s.mine, 'vendor/lib/a.txt')))
  await go('git rm -q vendor/lib'); await go('git commit -qm "Remove lib"'); assert.deepEqual([fs.existsSync(left), fs.existsSync(path.join(s.mine, 'vendor/lib'))], [true, false], 'git keeps its own folder of the submodule')
  await go('git status -s'); assert.match(await go('git log -1 --oneline'), /Remove lib/); await go('git push origin topic'); assert.equal(git(s.allowed, 'rev-parse', 'topic'), git(s.mine, 'rev-parse', 'topic'))
  for (const c of ['git fetch origin', 'git pull -q origin main', 'git stash', 'b=topic; git log -1 $b', 'npm --version']) await go(c)
  for (const c of ['npm --version', 'ls "$HOME"', 'git status']) await go(c, s.app)
  // it is put back, or its folder is removed as well
  await go(`git submodule add --force ${url} vendor/lib && git -C vendor/lib status`); await go('git rm -qf vendor/lib'); await go('rm -rf .git/modules/vendor/lib && git status -s'); assert.ok(!fs.existsSync(left))
})

test('a worktree of a submodule works in its own folder, whatever the submodule itself has set', async (t) => {
  const s = await clones(t), url = await overHttp(t, path.join(s.root, 'lib')), wt = path.join(s.home, 'work/subwt'), sub = path.join(s.mine, '.git/modules/lib'), top = (): string => git(wt, 'rev-parse', '--show-toplevel').trim()
  const go = async (c: string, cwd = s.mine): Promise<string> => { const r = await s.approve(c, cwd); assert.equal(r.status, 'done', `${c}: ${r.result}`); return r.result ?? '' }
  await go(`git submodule add ${url} lib`); await go('git commit -qm lib'); await go('git -C lib worktree add -q -b side ../../../work/subwt'); assert.equal(top(), fs.realpathSync(wt))
  const all = async (): Promise<void> => { for (const [c, cwd] of [['git status', wt], ['git log -1', wt], ['b=side; git log -1 $b', wt], ['npm --version', s.mine], ['git status', s.mine], ['npm --version', s.app]] as const) await go(c, cwd) }
  await all(); fs.writeFileSync(path.join(wt, 'b.txt'), 'x'); await go('git add -A && git commit -qm side', wt); assert.match(git(wt, 'show', '--stat', '--format=%s'), /^side\n\n b\.txt/)
  await go('git sparse-checkout set docs', wt); assert.equal(top(), fs.realpathSync(wt)); await all(); await go('git sparse-checkout disable', wt) // it gives each worktree settings of its own, and moves the one of the submodule
  // where git goes by the setting, it still counts: shared by all of them, or for this one
  const why = /The repository subwt works in a git folder because of its git setting core\.worktree, so nothing was run\. Change or remove that setting and ask again\./
  git(sub, 'config', 'core.worktree', '../../../lib'); assert.equal(top(), fs.realpathSync(sub)); for (const [c, cwd] of [['git status', wt], ['npm --version', s.app]] as const) await stopped(s, c, cwd, why)
  git(sub, 'config', '--file', 'config', '--unset', 'core.worktree'); await all(); git(sub, 'config', '--file', 'worktrees/subwt/config.worktree', 'core.worktree', path.join(s.mine, '.git')); await stopped(s, 'npm --version', s.app, why)
  // or from the moment that the command says so
  for (const d of ['', 'worktrees/subwt']) fs.rmSync(path.join(sub, d, 'config.worktree')); git(sub, 'config', '--file', 'config', '--unset', 'extensions.worktreeConfig'); git(sub, 'config', '--file', 'config', 'core.worktree', '../../../lib'); await all()
  await stopped(s, 'git config extensions.worktreeConfig true && git checkout -- .', wt, why)
  await go('git rm -qf lib'); await go('git commit -qm "no lib"'); await all()
})

test('settings for one worktree that git leaves out stop a command that can turn them on', async (t) => {
  const s = await clones(t), file = path.join(s.mine, '.git/config.worktree'), why = /The repository mine has settings in the file config\.worktree that git leaves out now, and this command can make git use them, so nothing was run\. Remove that file and ask again\./
  const go = async (c: string, cwd = s.mine): Promise<void> => { const r = await s.approve(c, cwd); assert.equal(r.status, 'done', `${c}: ${r.result}`); assert.deepEqual(s.ran(), [], c) }
  fs.writeFileSync(path.join(s.mine, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(s.mine, 'docs/a.md'), 'changed')
  git(s.mine, 'config', '--file', file, 'filter.x.clean', s.program('filter', 'cat'))
  for (const c of ['git sparse-checkout set docs', 'git sparse-checkout set docs && git add -A', 'git sparse-checkout init --cone; git status', 'git config extensions.worktreeConfig true && git add -A']) await stopped(s, c, s.mine, why)
  git(s.mine, 'config', 'extensions.worktreeConfig', 'false'); await stopped(s, 'git sparse-checkout set docs', s.mine, why); git(s.mine, 'config', '--unset', 'extensions.worktreeConfig')
  // turned on, but git goes by that only in a repository that has a version
  const config = path.join(s.mine, '.git/config'), was = fs.readFileSync(config, 'utf8'), on = (version: string): void => { fs.writeFileSync(config, was.replace(/^\s*repositoryformatversion.*\n/m, version)); git(s.mine, 'config', '--file', config, 'extensions.worktreeConfig', 'true') }
  for (const v of ['', '\trepositoryformatversion = -1\n']) { on(v); for (const c of ['git sparse-checkout set docs', 'git init -q; git status']) await stopped(s, c, s.mine, why) }
  fs.writeFileSync(config, was)
  await go('git status'); await go('git add -A && git commit -qm next') // git does not read the file there
  // in use, the settings were read and are off, and git keeps its own in that file
  git(s.mine, 'config', 'extensions.worktreeConfig', 'true'); fs.writeFileSync(path.join(s.mine, 'docs/a.md'), 'again'); await go('git sparse-checkout set docs && git add -A')
  git(s.mine, 'config', '--unset', 'extensions.worktreeConfig'); fs.rmSync(file); git(s.mine, 'reset', '-q', '--hard')
  for (const c of ['git sparse-checkout set docs', 'git sparse-checkout list', 'git sparse-checkout disable', 'npm --version']) await go(c)
})

test('what is left of a submodule and cannot be read stops only what can come to it', async (t) => {
  const s = await clones(t), left = path.join(s.mine, '.git/modules/vendor/lib'), config = path.join(left, 'config')
  git(s.mine, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', repo(path.join(s.home, 'work/from')), 'vendor/lib'); git(s.mine, 'commit', '-qm', 'lib'); const was = fs.readFileSync(config, 'utf8')
  fs.appendFileSync(config, '[broken\n'); const why = /The git settings in lib could not be read, so nothing was run\. Git says: bad config line \d+ in file repos\/mine\/\.git\/modules\/vendor\/lib\/config\. Repair that, or remove the folder repos\/mine\/\.git\/modules\/vendor\/lib when the submodule is gone, and ask again\./
  await stopped(s, 'git status', s.mine, why); await stopped(s, 'npm --version', s.app, why) // the submodule is still in use
  fs.writeFileSync(config, was); git(s.mine, 'rm', '-q', 'vendor/lib'); git(s.mine, 'commit', '-qm', 'no lib'); fs.appendFileSync(config, '[broken\n')
  for (const [c, cwd] of [['git status -s', s.mine], ['git push origin topic', s.mine], ['npm --version', s.app], ['ls "$HOME"', s.app], ['git status', s.app]] as const) { const r = await s.approve(c, cwd); assert.equal(r.status, 'done', `${c}: ${r.result}`) }
  for (const [c, cwd] of [['npm --version', s.mine], ['git submodule update --init', s.mine], ['cd ../mine && npm --version', s.app]] as const) await stopped(s, c, cwd, why)
  for (const [c, cwd] of [['git log', left], [`git --git-dir=${left} log`, s.app]] as const) await stopped(s, c, cwd, /git settings in lib could not be read, so nothing was run\. Git says: bad config line .* remove the folder repos\/mine\/\.git\/modules\/vendor\/lib when/)
  // settings that git can read and the server cannot are no reason to go on
  fs.writeFileSync(config, `${was}[x]\n\ty = ${'z'.repeat(1000)}\n`.concat(`\ty = ${'z'.repeat(1000)}\n`.repeat(4500))); await stopped(s, 'npm --version', s.app, /The git settings in lib could not be read, so nothing was run/)
})

test('a damaged or closed file in what is left of a submodule stops only what can come to it, and the message names it', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = await clones(t), left = path.join(s.mine, '.git/modules/vendor/lib'), at = (p: string): string => path.join(left, p), remove = 'or remove the folder repos/mine/.git/modules/vendor/lib when the submodule is gone, and ask again.'
  git(s.mine, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', repo(path.join(s.home, 'work/from')), 'vendor/lib'); git(s.mine, 'commit', '-qm', 'lib'); git(left, 'config', '--unset', 'core.worktree'); git(left, 'pack-refs', '--all'); git(left, 'config', 'core.worktree', '../../../../vendor/lib')
  const says = (r: { result?: string | null }, c: string, ...parts: string[]): void => { for (const p of [...parts, 'so nothing was run', remove]) assert.ok(r.result?.includes(p), `${c}: ${r.result}`) }
  const damage = (f: string, text: string) => (): (() => void) => { const was = fs.readFileSync(at(f)); fs.writeFileSync(at(f), text); return () => fs.writeFileSync(at(f), was) }
  const shut = (f: string) => (): (() => void) => { const was = fs.statSync(at(f)).mode; fs.chmodSync(at(f), 0); return () => fs.chmodSync(at(f), was) }
  // in use: every command that can go anywhere stops
  let back = damage('packed-refs', 'not one\n')(); let r = await s.approve('npm --version', s.app); assert.equal(r.status, 'failed', r.result); says(r, 'in use', 'The branches of the repository lib could not be read', 'unexpected line in repos/mine/.git/modules/vendor/lib/packed-refs'); back()
  back = shut('config')(); r = await s.approve('npm --version', s.app); assert.equal(r.status, 'failed', r.result); says(r, 'in use', 'repos/mine/.git/modules/vendor/lib/config'); back()
  git(s.mine, 'rm', '-q', 'vendor/lib'); git(s.mine, 'commit', '-qm', 'no lib'); fs.mkdirSync(at('branches'), { recursive: true }); fs.writeFileSync(at('branches/x'), '')
  for (const [make, file] of [[shut('config'), '/config'], [damage('packed-refs', 'not one\n'), '/packed-refs'], [shut('packed-refs'), '/packed-refs'], [damage('index', 'not one'), '/index'], [shut('index'), '/index'], [shut('refs/heads'), '/refs/heads'], [shut('branches/x'), '/branches/x'], [shut('.'), '']] as const) {
    back = make()
    for (const [c, cwd] of [['git status -s', s.mine], ['git push origin topic', s.mine], ['npm --version', s.app], ['ls "$HOME"', s.app], ['git status', s.app]] as const) { r = await s.approve(c, cwd); assert.equal(r.status, 'done', `${file}, ${c}: ${r.result}`) }
    for (const [c, cwd] of [['npm --version', s.mine], ['cd ../mine && npm --version', s.app]] as const) { r = await s.approve(c, cwd); assert.equal(r.status, 'failed', `${file}, ${c}: ${r.result}`); says(r, `${file}, ${c}`, `repos/mine/.git/modules/vendor/lib${file}`) }
    r = await s.approve(`git --git-dir=${left} log`, s.app); assert.equal(r.status, 'failed', `${file}: ${r.result}`); assert.match(r.result ?? '', /so nothing was run/); back()
  }
  r = await s.approve('npm --version', s.mine); assert.equal(r.status, 'done', r.result)
  // what else is in there is still looked at, and a folder that git can go into although nobody can list it stops every command
  fs.mkdirSync(at('modules/in'), { recursive: true }); git(at('modules/in'), 'init', '-q', '--bare'); git(at('modules/in'), 'config', 'include.path', 'x'); back = shut('config')(); await stopped(s, 'npm --version', s.app, /The repository in has the git setting include\.path/); back()
  fs.chmodSync(at('modules/in'), 0o300); r = await s.approve('npm --version', s.app); fs.chmodSync(at('modules/in'), 0o700); assert.equal(r.status, 'failed', r.result); assert.match(r.result ?? '', /^.*repos\/mine\/\.git\/modules\/vendor\/lib\/modules\/in could not be checked for git repositories \(EACCES\), so nothing was run\. Make it readable, or remove the folder repos\/mine\/\.git\/modules\/vendor\/lib\/modules\/in when/)
  // in the git folder of a repository, a branch in a folder named modules is no submodule
  fs.rmSync(at('modules'), { recursive: true }); for (const b of ['modules/x/y', 'feature/modules/a/b']) {
    git(s.mine, 'branch', b); const f = path.join(s.mine, '.git/refs/heads', b); fs.chmodSync(f, 0)
    await stopped(s, 'npm --version', s.app, new RegExp(`repos/mine/\\.git/refs/heads/${b} could not be checked for git repositories \\(EACCES\\), so nothing was run\\. Make it readable and ask again\\.`)); fs.chmodSync(f, 0o600)
  }
})
