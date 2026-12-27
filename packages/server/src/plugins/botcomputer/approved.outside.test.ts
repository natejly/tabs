import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { clones, git, ownerSet, repo, stopped } from './approved.testutil.js'
import { SEARCH } from './nested.js'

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
  // a folder that only the shell, another program or git's settings name, and one from the folder of a `-C` after it
  for (const c of [
    'git --work-tree="$PWD/../../work/o" rm -rqf .', 'W=$PWD/../../work/o; git --work-tree="$W" rm -rqf .', 'W=$PWD/../../work/o; export GIT_WORK_TREE=$W; git rm -rqf .', "sh -c 'git --work-tree=../../work/o rm -rqf .'", 'cd $PWD/../../work && git --work-tree=o --git-dir=../repos/mine/.git rm -rqf .',
    'git --work-tree=o -C ../../work --git-dir=../repos/mine/.git rm -rqf .', 'git config core.worktree ../../../work/o && git rm -rqf .',
  ]) { await stopped(s, c, s.mine, why); untouched(d, c) }
  // over a second link, and `git mv` there
  const via = path.join(s.home, 'work/via'), deep = path.join(s.mine, 'docs/deep'); fs.mkdirSync(via); fs.symlinkSync(d, path.join(via, 'deep')); fs.rmSync(path.join(o, 'docs')); fs.symlinkSync(via, path.join(o, 'docs')); fs.mkdirSync(deep); fs.writeFileSync(path.join(deep, 'b.md'), 'x'); git(s.mine, 'add', '-A'); git(s.mine, 'commit', '-qm', 'deep')
  await stopped(s, 'git --work-tree="$PWD/../../work/o" rm -rqf .', s.mine, /work\/o\/docs\/deep leads outside/); untouched(d, 'over a second link'); fs.rmSync(via, { recursive: true }); fs.rmSync(path.join(o, 'docs')); fs.symlinkSync(d, path.join(o, 'out')); fs.writeFileSync(path.join(o, 'a.txt'), 'one')
  for (const c of ['git --work-tree="$PWD/../../work/o" mv a.txt out/', "sh -c 'git --work-tree=../../work/o mv a.txt out/'", 'env git --work-tree=../../work/o mv a.txt out/']) { await stopped(s, c, s.mine, /The link work\/o\/out leads to a folder outside/); untouched(d, c) }
  await stopped(s, 'git config core.worktree ../../../work/o && git mv a.txt out/', s.mine, /moves a file to out\//); untouched(d, 'core.worktree')
  // a link out of the home that no file of a repository is behind does not matter for the rest
  let r = await s.approve('git --work-tree="$PWD" status', s.mine); assert.equal(r.status, 'done', r.result); fs.rmSync(path.join(o, 'out')); fs.symlinkSync(d, path.join(o, 'docs'))
  // the same folder in a command that leaves git where it is, and a link that stays in the home
  r = await s.approve('x=1; ls ../../work/o && git status', s.mine); assert.equal(r.status, 'done', r.result)
  fs.rmSync(path.join(o, 'docs')); fs.symlinkSync('../../repos/mine/docs', path.join(o, 'docs')); r = await s.approve('git --work-tree=../../work/o status', s.mine); assert.equal(r.status, 'done', r.result)
})

test('git mv does not go through a link out of the Bot\'s computer', async (t) => {
  const s = await clones(t), d = papers(s), out = path.join(s.mine, 'out'); fs.symlinkSync(d, out); fs.mkdirSync(path.join(s.mine, 'sub'))
  for (const c of ['git mv a.txt out/', 'git mv -f a.txt out/a.md', 'git mv docs out/docs', 'git mv a.txt ./sub/../out/deep/', `git mv a.txt '${out}/x'`, 'cd sub && git mv ../a.txt ../out/', 'git -C sub mv ../a.txt ../out/', 'npm --version && git mv a.txt out/']) { await stopped(s, c, s.mine, /moves a file to .*, which leads to a folder outside the Bot's computer/); untouched(d, c) }
  for (const c of ['f=a.txt; git mv $f out/', 'for f in *.txt; do git "mv" $f out/; done', "sh -c 'git mv a.txt out/'", 'env git mv a.txt out/', "git rebase -x 'git mv a.txt out/' HEAD~1", "git bisect start HEAD HEAD~1 && git bisect run sh -c 'git mv a.txt out/'", "git -c alias.x='!git mv a.txt out/' x", 'c=mv; git $c a.txt out/', 'G=git; $G mv a.txt out/']) { await stopped(s, c, s.mine, /The link repos\/mine\/out leads to a folder outside the Bot's computer, and this command can move a file there/); untouched(d, c) }
  // the settings can name another working folder, and the names count from there
  const g = path.join(s.home, 'work/g'); fs.renameSync(path.join(s.mine, '.git'), g); git(g, 'config', 'core.worktree', s.mine); await stopped(s, `git --git-dir=${g} mv a.txt out/`, path.join(s.home, 'work'), /moves a file to out\//); untouched(d, 'core.worktree'); fs.renameSync(g, path.join(s.mine, '.git')); git(s.mine, 'config', '--unset', 'core.worktree')
  // moves that stay in the home, and commands that only have the word in them
  const kept = path.join(s.home, 'work/kept'); fs.mkdirSync(kept); fs.symlinkSync(kept, path.join(s.mine, 'in'))
  for (const c of ['git mv a.txt docs/', 'git mv docs/a.md sub/ && git commit -qm "git mv x out/"', 'echo "git mv a out/" && git status', 'git mv docs in/docs', 'x=1; git status; mv sub/a.md sub/b.md']) { const r = await s.approve(c, s.mine); assert.equal(r.status, 'done', `${c}: ${r.result}`) }
  untouched(d, 'afterwards')
  // in a submodule
  git(s.mine, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', repo(path.join(s.home, 'work/from')), 'lib'); fs.symlinkSync(d, path.join(s.mine, 'lib/out')); fs.rmSync(out)
  await stopped(s, "git submodule foreach 'git mv a.txt out/'", s.mine, /The link repos\/mine\/lib\/out leads to a folder outside/); untouched(d, 'submodule')
})

test('a link out of the Bot\'s computer can itself be moved', async (t) => {
  const s = await clones(t), d = papers(s), at = (p: string): string => path.join(s.mine, p); fs.symlinkSync(d, at('data')); fs.mkdirSync(at('in')); fs.symlinkSync(d, at('in/out')); git(s.mine, 'add', '-A'); git(s.mine, 'commit', '-qm', 'links')
  // but nothing goes through it by its new name
  for (const c of ['git mv data data2 && git mv a.txt data2/', 'git mv data docs/ && git mv a.txt docs/data/', 'git mv in in2 && git mv in2 in3 && git mv a.txt in3/out/', 'git mv data x && git mv in data && git mv a.txt x/', 'cd docs && git mv ../data ../x && cd .. && git mv a.txt x/']) { await stopped(s, c, s.mine, /moves a file to .*, which leads to a folder outside/); untouched(d, c) }
  // a file that is tracked behind a link is not the link
  fs.renameSync(at('docs'), at('kept')); fs.symlinkSync(d, at('docs')); await stopped(s, 'git mv docs/a.md b.md', s.mine, /index of the repository mine names docs, which is not in its working folder/); untouched(d, 'from behind a link'); fs.rmSync(at('docs')); fs.renameSync(at('kept'), at('docs'))
  let r = await s.approve('git mv data data2 && git status -s', s.mine); assert.equal(r.status, 'done', r.result); assert.match(r.result ?? '', /R {2}data -> data2/)
  r = await s.approve('git mv data2 in docs/ && git mv a.txt docs/in/', s.mine); assert.equal(r.status, 'done', r.result); assert.deepEqual([fs.readlinkSync(at('docs/data2')), fs.existsSync(at('docs/in/a.txt'))], [d, true])
  // the word in a message moves nothing
  r = await s.approve('git commit -qm "mv a to b"; echo $HOME >/dev/null', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(git(s.mine, 'log', '-1', '--format=%s'), 'mv a to b\n'); untouched(d, 'afterwards')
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

test('a repository does not have a pull or a rebase drop commits, or start a program for it', async (t) => {
  /** `topic` in the clone and `one` and `two` in the other repository each have a commit more than `main`, and so has `side`. */
  const both = async (): Promise<Clones> => {
    const s = await clones(t), add = (dir: string, b: string): void => { git(dir, 'checkout', '-qb', b, 'main'); fs.writeFileSync(path.join(dir, b), b); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', b) }
    for (const b of ['one', 'two']) add(s.allowed, b)
    add(s.mine, 'side'); git(s.mine, 'checkout', '-q', 'topic'); git(s.mine, '-c', 'protocol.file.allow=always', 'fetch', '-q', 'origin'); return s
  }
  const has = (s: Clones, dir = s.allowed): string => git(dir, 'ls-tree', '--name-only', 'topic').trim().replaceAll('\n', ' ')
  let s = await both(); git(s.mine, 'config', 'pull.octopus', 'ours'); let r = await s.approve('git pull --no-rebase origin one two && git push origin topic', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(has(s), 'a.txt docs one two')
  // git goes by the first value of this one for a rebase and a cherry-pick, so no other value can replace it. For a name that is not its own it starts `git merge-<name>`
  s = await both(); fs.mkdirSync(path.join(s.mine, 'git-merge-..')); fs.copyFileSync(s.program('strategy'), path.join(s.mine, 'x')); fs.chmodSync(path.join(s.mine, 'x'), 0o755)
  for (const v of ['ours', '../../x', 'resolve', 'Ort', 'ort ours', '']) for (const c of ['git pull --rebase origin one && git push origin topic', 'git pull origin one && git push origin topic', 'git pull --no-rebase origin one', 'git rebase origin/one', 'git cherry-pick side', 'v=1; git rebase origin/one']) {
    git(s.mine, 'config', 'pull.twohead', v); git(s.mine, 'config', 'pull.rebase', 'true'); await stopped(s, c, s.mine, /repository mine has the git setting pull\.twohead, which cannot be switched off/); assert.equal(has(s, s.mine), 'a.txt docs', `${v}: ${c}`)
  }
  // git's usual way by either of its names, and one that the owner chose
  for (const v of ['ort', 'recursive']) for (const [c, then] of [['git pull --rebase origin one', 'a.txt docs one'], ['git pull --no-rebase origin one', 'a.txt docs one'], ['git cherry-pick side', 'a.txt docs side']] as const) { s = await both(); git(s.mine, 'config', 'pull.twohead', v); r = await s.approve(`${c} && git push origin topic`, s.mine); assert.equal(r.status, 'done', `${v}: ${c}: ${r.result}`); assert.equal(has(s), then) }
  s = await both(); ownerSet(s, 'pull.twohead', 'resolve'); r = await s.approve('git pull --rebase origin one && git push origin topic', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(has(s), 'a.txt docs one')
})

test('the layout for a merge tool starts no program', async (t) => {
  const s = await clones(t), bin = path.join(s.root, 'bin'), was = process.env.PATH; fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'vim'), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); process.env.PATH = `${bin}:${was}`; t.after(() => { process.env.PATH = was })
  fs.writeFileSync(path.join(s.mine, 'a.txt'), 'mine'); git(s.mine, 'commit', '-qam', 'mine'); git(s.mine, 'checkout', '-qb', 'other', 'HEAD~1'); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'other'); git(s.mine, 'commit', '-qam', 'other'); assert.throws(() => git(s.mine, 'merge', 'topic'))
  git(s.mine, 'config', 'mergetool.vimdiff.layout', '`env>ran_here`'); const r = await s.approve('git mergetool -y -t vimdiff', s.mine)
  assert.ok(!/nothing was run/.test(r.result ?? ''), r.result); assert.match(r.result ?? '', /a\.txt/); assert.ok(!fs.existsSync(path.join(s.mine, 'ran_here')), 'the value of the setting did not run')
})

test('names that a Bot wrote do not keep the server from its other work', async (t) => {
  const limits = { ...SEARCH }; t.after(() => { Object.assign(SEARCH, limits) })
  const s = await clones(t), many = path.join(s.home, 'work/many'), put = (name: string, text: string): void => { fs.rmSync(many, { recursive: true, force: true }); for (let i = 0; i < 300; i++) { const d = path.join(many, String(i)); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, name), text) } }
  for (let i = 0; i < 10; i++) repo(path.join(s.home, `work/r${i}`))
  // how many names are followed before anything else gets its turn
  const was = fs.realpathSync.native; let now = 0, most = 0, all = 0, on = true
  t.mock.method(fs.realpathSync, 'native', ((...a: Parameters<typeof was>) => { all++; most = Math.max(most, ++now); return was(...a) }) as typeof was); const turn = (): void => { now = 0; if (on) setImmediate(turn) }; turn(); t.after(() => { on = false })
  const go = async (): Promise<void> => { all = most = 0; const r = await s.approve('npm --version', s.mine); assert.equal(r.status, 'done', r.result) }
  // a file like the one git keeps for a worktree, which counts in any folder
  put('gitdir', '../../../repos/mine/.git\n'); await go(); assert.ok(all > 3000, String(all)); assert.ok(most < 1000, `${most} of ${all}`)
  fs.rmSync(many, { recursive: true }); fs.appendFileSync(path.join(s.mine, '.git/config'), `[mailmap]\n${'\tfile = docs/a.md\n'.repeat(300)}`); await go(); assert.ok(all > 3000, String(all)); assert.ok(most < 1000, `${most} of ${all}`)
  SEARCH.lookups = 500; await stopped(s, 'npm --version', s.mine, /too many links and file names to follow/); Object.assign(SEARCH, limits)
  put('.git', `gitdir: ${s.mine}/.git\n`); SEARCH.ways = 200; await stopped(s, 'npm --version', s.mine, /more than 200 files and links that lead to a git folder/)
})
