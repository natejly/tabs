import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { execPairsOf, HARDEN } from '../../gitenv.js'
import { real } from '../claude-code/realpath.js'
import { under } from '../claude-code/secretpaths.js'
import { inTheWay, isWorkingPath } from './gitfiles.js'
import { resolveIn } from './home.js'
import { andAsk, fold, inRepository, isGitName, MODULE, paced, partsOf, repositorySearch, SEARCH, topOf, Unreadable } from './nested.js'
import { movesOf, plainSteps, tripsOf, type Move, type Trip } from './plaincommand.js'
import { pathValues, segments } from './policy.js'

// Git for a command the owner approved. It uses the owner's sign-in in a repository the Bot set up, so git does what the approval card shows: the repository's own hooks, aliases, helper programs and connection settings stay off.

type Env = NodeJS.ProcessEnv
const git = async (args: string[], cwd: string, env: Env, maxMb = 4): Promise<string> => String((await promisify(execFile)('git', args, { cwd, env, timeout: 10_000, maxBuffer: maxMb * 1024 * 1024 })).stdout)

/** What a message calls the repository at `dir`, its folder or its git folder. */
const nameOf = (dir: string): string => path.basename(dir.replace(/[\\/]\.git$/i, ''))

interface Setting { scope: string; key: string; value: string }
/** From the owner's files, not a repository's. */
const own = (s: Setting): boolean => s.scope === 'global' || s.scope === 'system'
/** What the owner set for `key`, given to the setting `as`. */
const ownersFor = (owner: Setting[], key: string, as = key): [string, string][] => owner.filter((s) => s.key === key).map((s) => [as, s.value])
/** The error for `what` in the git folder `dir`, which a git command could not read. Unreadable when git itself says that it cannot (128), not when there was too much of it or it took too long. */
function notRead(e: unknown, home: string, dir: string, what: string): Error {
  const { code, stderr } = e as { code?: string | number; stderr?: string }, why = `${what} could not be read, so nothing was run.`
  if (code !== 128) return new Error(why)
  const lines = (stderr ?? '').split('\n'), says = (lines.find((l) => l.startsWith('fatal: ')) ?? lines[0]!).replace(/^\w+: /, '').replaceAll(`${home}${path.sep}`, '').slice(0, 300)
  return new Unreadable(`${why} Git says: ${says}. ${andAsk(home, 'Repair that', dir)}`)
}
/**
 * Every git setting that counts in `cwd`, or in the repository whose git folder is `gitDir`. Undefined without git, or without the folder.
 * Git is told to work in `home`: it reads nothing when the working folder that the settings name is gone, as after a `git rm` of a submodule.
 */
async function settingsAt(home: string, cwd: string, env: Env, gitDir?: string): Promise<Setting[] | undefined> {
  const dir = gitDir ?? cwd, name = nameOf(dir)
  let f: string[]
  try { f = (await git([...(gitDir ? [`--git-dir=${gitDir}`] : []), `--work-tree=${home}`, 'config', '--show-scope', '--null', '--list'], cwd, { ...env, LC_ALL: 'C' })).split('\0') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw notRead(e, home, dir, `The git settings in ${name}`)
  }
  const all = Array.from({ length: f.length >> 1 }, (_, i): Setting => { const s = f[2 * i + 1]!, n = s.indexOf('\n'); return { scope: f[2 * i]!, key: n < 0 ? s : s.slice(0, n), value: n < 0 ? '' : s.slice(n + 1) } })
  const bad = all.find((s) => !own(s) && refused(s))
  if (bad) throw new Error(`The repository ${name} has the git setting ${bad.key.slice(0, 100)}, which cannot be switched off for an approved command, so nothing was run. Remove it there and ask again.`)
  return all
}

/**
 * Settings that an approved command does not take from a repository, and that no other value can replace: one read from a file that can change on the way, a program where git goes by the first value it reads or runs them all,
 * the branches that a push goes to, where a cleanup puts what it drops, where git's mail commands connect, how a sign-in helper works, and a name that is not text.
 * Also another way to merge than git's usual one: a rebase and a cherry-pick go by the first value. With `ours` they drop commits, and for a name that is not git's own they start a program, which can be one in the working folder.
 */
const refused = ({ key, value }: Setting): boolean => (key === 'core.worktree' ? value : key).includes('\uFFFD') || /^(?:include(?:if\..+)?\.path|gc\.(?:recentobjectshook|repackfilterto)|remote\..+\.push|(?:imap|sendemail)\..+|credential\.(?!(?:.+\.)?(?:helper|username|usehttppath)$).+)$/s.test(key)
  || (/^remote\..+\.(?:receive|upload)pack$/s.test(key) && !/^git-(?:receive|upload)-pack$/.test(value)) || (key === 'pull.twohead' && !/^(?:ort|recursive)$/.test(value))

/**
 * Connection settings that a repository does not choose where the owner's sign-in is used, with git's default for each: what git connects through and to, what proves who the server is, and what is sent along.
 * Empty certificates fail the connection; no value here loosens one.
 */
const CONNECTION: Record<string, string> = {
  proxy: '', proxyauthmethod: 'anyauth', proxysslcert: '', proxysslkey: '', proxysslcainfo: '', curloptresolve: '', followredirects: 'initial',
  sslverify: 'true', sslcainfo: '', sslcapath: '', sslbackend: '', sslversion: '', sslcipherlist: '', schannelcheckrevoke: 'true', schannelusesslcainfo: 'false',
  sslcert: '', sslkey: '', sslcerttype: '', sslkeytype: '', extraheader: '', cookiefile: '', savecookies: 'false', emptyauth: 'auto', delegation: 'none',
}
/** Settings that make git do more, or something else, than the command says, with git's default for each: what is pushed as well, options for a merge and the way to merge more than two branches (`ours` drops what was pulled), lines in the list of a rebase, files that go into a commit or a repository, and names in a commit that stand for `.git`. */
const ASIDE: [RegExp, string][] = [
  [/^remote\..+\.mirror$/s, 'false'], [/^push\.followtags$/, 'false'], [/^push\.pushoption$/, ''], [/^branch\..+\.mergeoptions$/s, ''], [/^pull\.octopus$/, 'octopus'], [/^rebase\.instructionformat$/, ''],
  [/^init\.templatedir$/, ''], [/^(?:commit\.template|format\.signaturefile)$/, '/dev/null'], [/^format\.outputdirectory$/, '.'], [/^fetch\.bundleuri$/, ''], // files and folders that git would copy from, or write to
  [/^mergetool\..+\.layout$/s, ''], // the script for vimdiff runs what is in it
  [/^core\.protect(?:hfs|ntfs)$/, 'true'], [/^core\.unsetenvvars$/, 'PERL5LIB'], // on Windows: variables that git's own children do not get, such as the ones made here
]
/**
 * Settings that name a file whose text git shows, or puts into what it shows. It reads the first two kinds whatever comes after them, and without the attributes a file would not go through its filter. So these may only name a file in the home.
 * The value of a skipList is a list, which can hold a second file.
 */
const READS_FILE = /^(?:blame\.ignorerevsfile|(?:(?:fetch|receive)\.)?fsck\.skiplist|core\.attributesfile|mailmap\.file)$/
/** Where `p` is there and leads out of the home, or cannot be checked. Not path.join: a `..` after a link goes up from where the link leads. */
const outside = (home: string, p: string): boolean => { try { return !under(fs.realpathSync.native(p), home) } catch (e) { return !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') } }
type Pace = ReturnType<typeof paced>
/** The same for what `p` names from each of the folders. */
async function outsideFrom(home: string, folders: string[], p: string, pace: Pace): Promise<boolean> { for (const at of path.isAbsolute(p) ? [p] : folders.map((f) => `${f}/${p}`)) { await pace(); if (outside(home, at)) return true } return false }
/** Is it a file that git would read outside the home? What git replaces in a path (`~`, `%(prefix)`, `:(optional)`) leads there or cannot be checked. */
const readsOutside = async ({ key, value }: Setting, home: string, folders: string[], pace: Pace): Promise<boolean> => READS_FILE.test(key) && (/^(?:~|%\(|:\()/.test(value) || (key.endsWith('skiplist') && /[ ,|]/.test(value)) || outsideFrom(home, folders, value, pace))
/** The values of push.default with which a push that names no branch sends the one that is checked out, under its own name, or nothing. The others can send it to a branch that the repository names, or send more. */
const ONE_BRANCH = ['simple', 'current', 'nothing']
/** How commits and tags are signed and checked. */
const SIGNING = /^(?:(?:commit|push|tag)\.gpgsign|tag\.forcesignannotated|gpg\..+|log\.showsignature|merge\.verifysignatures|user\.signingkey)$/s
/** What takes the place of a setting that a repository made itself, where one is needed on top of execPairsOf: git's default, then what the owner set. */
function replaced({ key, value }: Setting, owner: Setting[]): [string, string][] {
  const last = key.slice(key.lastIndexOf('.') + 1), owners = (k: string) => ownersFor(owner, k, key)
  if (key.startsWith('alias.')) return [[key, '']]
  const aside = ASIDE.find(([k]) => k.test(key))
  if (aside) return [[key, aside[1]], ...owners(key)]
  if (/^submodule\..*\.update$/s.test(key) && value.startsWith('!')) return [[key, 'checkout']]
  if (/^(?:http\.|remote\..+\.proxy)/s.test(key) && Object.hasOwn(CONNECTION, last)) { const o = owners(key); return [[key, CONNECTION[last]!], ...(o.length || last !== 'proxy' ? o : owners('http.proxy'))] }
  if (key === 'ssh.variant') return [[key, 'auto'], ...owners(key)]
  if (key === 'interactive.difffilter') return [[key, 'cat'], ...owners(key)]
  return /^(?:(?:browser|difftool|man|mergetool)\..+\.path|instaweb\..+|lfs\.(?:.+\.)?(?:path|standalonetransferagent)|svn\.authorsprog)$/s.test(key) ? [[key, ''], ...owners(key)] : [] // the other programs that git's documentation and Git LFS list
}

/** Each folder's git settings are read before the command starts, so it may not name any number of them. */
const FOLDERS_MAX = 40
/** Does word `i` of a step say where git goes? A step that starts git in another way (`sh -c 'git ...'`, `env git ...`) counts with every word, and what a script or `make` does with a folder is not looked at. */
const takesGit = (words: string[], i: number): boolean => words[0] === 'cd' || (words[0] === 'git'
  ? ['-C', '-c', '--git-dir', '--work-tree'].includes(words[i - 1]!) || /^--(?:git-dir|work-tree)=/.test(words[i]!)
  : words.some((w) => /(?:^|[\s;&|(])(?:git|cd|pushd)(?:\s|$)/.test(w)))
/**
 * Where a command works: `cwd` and each folder in the home that it names. Throws when git would start in a repository outside the home that is not one of `sources`, the owner's own.
 * `read`: the steps are what the shell will run, so a folder outside that is only copied from or deleted does not matter.
 */
function foldersOf(home: string, cwd: string, steps: string[][], read: boolean, sources: string[]): string[] {
  const all = [cwd]
  for (const words of steps) for (const [i, word] of words.entries()) for (const v of pathValues(word)) for (const from of [...all]) for (const p of [path.resolve(from, v), path.isAbsolute(v) ? v : `${from}/${v}`]) { // `x/..` is not the same folder for `cd` and `git -C` when x is a link
    let dir: string
    try { if (!fs.statSync(p).isDirectory()) continue; dir = fs.realpathSync.native(p) } catch { continue }
    if (all.includes(dir) || (!under(dir, home) && (sources.some((s) => under(dir, s)) || (read && !takesGit(words, i))))) continue
    if (!under(dir, home) && inRepository(dir)) throw new Error(`The folder ${v.slice(0, 150)} is in a git repository outside the Bot's computer, so nothing was run.`)
    if (all.push(dir) > FOLDERS_MAX) throw new Error('That command names too many folders to check, so nothing was run.')
  }
  return all.filter((d, i) => !i || under(d, home))
}

/** The setting with which git goes by `core.worktree` in a linked worktree too, not only in the repository that has it. */
const PER_WORKTREE = /extensions\.worktreeconfig/i
/** A command that sets where a repository works. */
const SETS_TREE = new RegExp(`core\\.worktree|${PER_WORKTREE.source}`, 'i')
/** What a command says to have git use another git folder or working folder than the ones around it. */
const ELSEWHERE = new RegExp(`--(?:git-dir|work-tree)|GIT_(?:DIR|WORK_TREE)|${SETS_TREE.source}`, 'i')
/**
 * The folders in the home where a command has a repository work that is not around them: none when it says nothing about it. Undefined when only the shell or another program can read which: a variable, a command in a word (`sh -c`), a setting that it changes.
 * `at`: every folder that it names. `steps`: what plainSteps says, and `words` the same or what can be read otherwise.
 */
function workFolders(home: string, at: string[], steps: string[][] | undefined, words: string[][]): string[] | undefined {
  const says = words.flatMap((step) => step.flatMap((w, i) => (ELSEWHERE.test(w) ? [{ w, folder: w.includes('=') ? w.slice(w.indexOf('=') + 1) : step[i + 1] ?? '' }] : [])))
  if (!says.length) return []
  if (!steps || says.some(({ w, folder }) => !folder || /\s/.test(w) || SETS_TREE.test(w))) return undefined
  const all = new Set(at) // git takes `--work-tree` from the folder of a `-C` after it as well, and a `..` after a link from where the link leads
  for (const { folder } of says) for (const d of at) try { const to = fs.realpathSync.native(path.isAbsolute(folder) ? folder : `${d}/${folder}`); if (under(to, home)) all.add(to) } catch { /* not there: nothing is behind a link in it */ }
  return [...all]
}

/** For a look at a repository before its settings are switched off: git starts nothing, and fetches nothing that is missing. */
const LOOK: Env = { LC_ALL: 'C', GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' }
const NOT_ONE = /not a git repository/i // it only looks like one: git goes nowhere either
/**
 * Git does not check the paths in an index that it reads. With one that is outside the working folder, a plain `git add -A`, `git restore .` or `git rm` stores, writes or deletes that file, and with one in `.git` it changes the settings that were read here.
 * `git rm` also follows a link in the place of a folder, and for a submodule one in the place of the submodule itself. `trees`: where the repository works. `named`: folders where the command itself can have it work, undefined for any in the home.
 * `links`: the links in the home, by the last part of their names.
 */
async function checkIndex(home: string, dir: string, trees: string[], named: string[] | undefined, links: Map<string, string[]>, env: Env, pace: Pace): Promise<void> {
  if (!fs.existsSync(path.join(dir, 'index'))) return
  const list = await git([`--git-dir=${dir}`, `--work-tree=${home}`, 'ls-files', '-s', '-z'], home, { ...env, ...LOOK }, 256).catch((e: Error) => {
    if (NOT_ONE.test(e.message)) return ''
    throw notRead(e, home, dir, `The list of files in the repository ${nameOf(dir)}`)
  })
  const refuse = (p: string): never => { throw new Error(`The index of the repository ${nameOf(dir)} names ${p.slice(0, 150) || 'a file without a name'}, which is not in its working folder, so nothing was run. Take it out of the index and ask again.`) }
  const folders = new Set<string>()
  for (const l of list.split('\0').slice(0, -1)) { await pace(0); const p = l.slice(l.indexOf('\t') + 1); if (!isWorkingPath(p)) refuse(p); folders.add(l.startsWith('160000 ') ? p : path.posix.dirname(p)) } // mode, object, stage, tab, path
  if (!links.size) return
  const behind = new Map<string, string[]>(), names = new Set<string>() // behind: the folders of files, by how a disk can spell them, each with a `/` at its end. names: those of links that are on the way to one
  for (const f of folders) {
    await pace(0)
    const as = `${fold(f)}/`, same = behind.get(as); let on = false
    for (const n of as.split('/')) if (links.has(n)) { names.add(n); on = true }
    if (same) same.push(f); else if (on) behind.set(as, [f])
    if (behind.size > SEARCH.folders) throw new Error(`The index of the repository ${nameOf(dir)} has more than ${SEARCH.folders} folders to check, so nothing was run.`)
  }
  const sorted = [...behind.keys()].sort(), itsOwn = new Set(trees), any = named && new Set(named)
  for (const n of names) for (const l of links.get(n)!) for (let tree = path.dirname(l); ; tree = path.dirname(tree)) {
    await pace(0)
    if (itsOwn.has(tree) || !any || any.has(tree)) {
      const way = `${fold(path.relative(tree, l)).split(path.sep).join('/')}/`
      let i = 0; for (let end = sorted.length; i < end;) { const mid = (i + end) >> 1; if (sorted[mid]! < way) i = mid + 1; else end = mid }
      for (; sorted[i]?.startsWith(way); i++) for (const f of behind.get(sorted[i]!)!) {
        await pace(1 + (f.split('/').length >> 4)) // one that is not there is looked for from the end, folder by folder
        if (under(real(path.join(tree, f)), home)) continue
        if (itsOwn.has(tree)) refuse(f)
        throw new Error(`${path.relative(home, path.join(tree, f)).slice(0, 150)} leads outside the Bot's computer, and the repository ${nameOf(dir)} has files in ${f.slice(0, 150)}, so nothing was run. Remove that link and ask again.`)
      }
    }
    if (tree === path.dirname(tree)) break
  }
}

/**
 * `git mv` goes through a link too, in the place it moves to. What it moves is the link itself, or a file that the index names, which checkIndex looks at. `moves`: those in the command, and undefined when one cannot be told:
 * then no link in `trees`, undefined for the whole home, may lead to a folder outside. One that is not `sure` can run in any of `folders`. `worksIn`: the working folder of a repository around a folder that is outside it, where names count from then.
 */
async function checkMoves(home: string, moves: Move[] | undefined, folders: string[], worksIn: (dir: string) => string[], trees: string[] | undefined, links: Map<string, string>, pace: Pace): Promise<void> {
  if (moves?.slice(0, -1).some((m) => m.stands)) throw new Error('This command moves the folder that it runs in, and then has another git mv, so nothing was run. Run the steps one at a time.') // names count from another place then
  const isFolderAt = (p: string): boolean => { try { return fs.statSync(p).isDirectory() } catch { return false } }, isFileAt = (p: string): boolean => { try { return fs.statSync(p).isFile() } catch { return false } }
  const linkAt = (p: string): string | undefined => { try { return fs.readlinkSync(p) } catch { return undefined } }
  const moved = new Map<string, { n: number; from: string }[]>(), left = new Set<string>(); let longest = 0 // the names that the `git mv`s before this one gave to a folder or a link, with the names they had then; left: names that something was moved or taken away from. By `fold`, some disks take each spelling for the same name
  const goneFrom = (p: string): boolean => { for (let d = p; under(d, home); d = path.dirname(d)) if (left.has(fold(d))) return true; return false }
  let done: [string, string][] | undefined = [] // while each `git mv` is known to have done what it says: the name it gave, and the one before
  /** Is `p` a folder by now, for sure? */
  const isFolderNow = (p: string): boolean => {
    let at = p
    for (let i = (done?.length ?? 0) - 1; i >= 0; i--) { const [place, from] = done![i]!; if (under(at, place)) at = from + at.slice(place.length); else if (under(at, from)) return false }
    return !!done && isFolderAt(at)
  }
  /** Where on the disk what has the name `p` before the `n`th `git mv` can be now: there, or where one of those before it took it, or a folder around it, from. Each of them may have failed, so none says for sure. */
  const was = async (p: string, n: number): Promise<string[]> => {
    const seen = new Map([[p, n]])
    for (const todo = moved.size ? [p] : []; todo.length;) {
      const at = todo.pop()!, before = seen.get(at)!
      for (let to = at.length > longest ? at.slice(0, at.lastIndexOf(path.sep, longest)) : at; under(to, home); to = path.dirname(to)) for (const m of moved.get(fold(to)) ?? []) {
        const from = m.from + at.slice(to.length)
        if (m.n < before && !(seen.get(from)! >= m.n)) { await pace(); seen.set(from, m.n); todo.push(from) }
      }
    }
    return [...seen.keys()]
  }
  /** The places that `p` leads to before the `n`th `git mv`, over links as they are by then: a relative one that was moved leads somewhere else. For a link at the end only when it leads to a folder, git replaces another one. As for the system, 40 links are the end of it. */
  const leads = async (p: string, n: number): Promise<string[]> => {
    const ends = new Set<string>(), seen = new Set<string>(), start = under(p, home) ? home : path.parse(p).root
    for (const todo: { dir: string; names: string[]; over: number; link?: string }[] = [{ dir: start, names: partsOf(p.slice(start.length)), over: 0 }]; todo.length;) {
      const { dir, names: [name, ...names], over, link } = todo.pop()!, state = `${dir}\0${[name, ...names].join('/')}`
      if (seen.has(state)) continue
      seen.add(state); await pace((over && 1) + ((names.length + dir.length) >> 8)) // a link can add names without end, and one with thousands of names in it costs more
      if (name === undefined) { ends.add(link && !(await was(dir, n)).some(isFolderAt) ? link : dir); continue }
      if (!name || name === '.' || name === '..') { todo.push({ dir: name === '..' ? path.dirname(dir) : dir, names, over, link }); continue }
      const at = path.join(dir, name), targets = (await was(at, n)).map(linkAt)
      if (targets.includes(undefined) || left.has(fold(at))) todo.push({ dir: at, names, over, link })
      for (const to of targets) if (to !== undefined && over < 40) { await pace(); todo.push({ dir: path.isAbsolute(to) ? path.parse(to).root : dir, names: [...partsOf(to), ...names], over: over + 1, link: names.length ? link : link ?? at }) }
    }
    return [...ends]
  }
  for (const [n, { from, to, at, sure, force, gone, after }] of (moves ?? []).entries()) {
    const own = new Set<string>(), next: [string, string][] = [], did: [string, string][] = []; let one = sure && !force
    if (!after) done = undefined
    for (const d of gone) for (const x of [d, ...await leads(d, n)]) left.add(fold(x))
    for (const d of at) for (const f of await leads(d, n)) if (under(f, home)) for (const x of [f, ...worksIn(f)]) own.add(x)
    for (const f of new Set([...own, ...sure ? [] : folders])) { // git takes the `..` out of a name before it looks, and refuses one that then leaves the working folder
      const p = path.resolve(f, to), ends = path.isAbsolute(to) || under(p, home) ? await leads(p, n) : []
      for (const end of ends) if ((await was(end, n)).some((d) => !under(real(isFolderAt(d) ? d : path.dirname(d)), home))) throw new Error(`This command moves a file to ${to.slice(0, 150)}, which leads to a folder outside the Bot's computer${own.has(f) ? '' : ` from ${path.relative(home, f) || 'the home folder'}`}, so nothing was run.`)
      const into = ends.map((end) => isFolderAt(end) || isFolderNow(end)); one &&= own.size === 1 && ends.length === 1
      for (const name of from) {
        const s = path.resolve(f, name)
        if (one) did.push([isFolderNow(ends[0]!) ? path.join(ends[0]!, path.basename(s)) : ends[0]!, s])
        if ((await was(s, n)).every(isFileAt)) continue // nothing is behind it
        for (const [i, end] of ends.entries()) {
          next.push([path.join(end, path.basename(s)), s])
          if (from.length === 1 && (!into[i] || goneFrom(end))) next.push([end, s])
        }
        if (force && from.length === 1 && !to.endsWith('/')) for (const d of await leads(path.dirname(p), n)) { const place = path.join(d, path.basename(p)); if ((await was(place, n)).some((x) => linkAt(x) !== undefined)) next.push([place, s]) } // a link there is replaced, also one to a folder
      }
    }
    done = one && done ? [...done, ...did] : undefined
    for (const [place, s] of next) { left.add(fold(s)); longest = Math.max(longest, 3 * place.length); const m = { n, from: s }, name = fold(place), same = moved.get(name); if (same) same.push(m); else moved.set(name, [m]) } // three times: in another spelling it can be longer
  }
  if (!moves) for (const [l, to] of links) {
    if (under(to, home)) continue
    await pace()
    if ((!trees || trees.some((t) => under(l, t))) && isFolderAt(to)) throw new Error(`The link ${path.relative(home, l)} leads to a folder outside the Bot's computer, and this command can move a file there with git mv, so nothing was run. Remove the link, or ask for the git mv in a command of its own, without variables and patterns.`)
  }
}

/** What the repositories that git can come to from the folders `at` set, those inside another one too. `may`: what the command could do there, `roam` when it can go to any folder, `named` what workFolders says, `moves` what movesOf says, and `perWorktree` when it sets PER_WORKTREE. */
async function repositorySettings(home: string, at: string[], env: Env, sources: string[], may: { push: boolean; rebase: boolean; goesOn: boolean; roam: boolean; named: string[] | undefined; moves: Move[] | undefined; perWorktree: boolean }): Promise<Setting[][]> {
  const search = repositorySearch(home, may.roam, sources), all = new Map<string, Setting[]>(), from = at.map((d) => topOf(home, d)), pace = paced()
  const tops = new Map<string, string>() // tops: the working folder that a repository's own settings name
  const { unread } = search
  /** Goes on when git cannot read something in what it keeps for a submodule: only a command that comes to it stops. */
  const without = (dir: string, e: unknown): void => { if (!(e instanceof Unreadable && MODULE.test(dir))) throw e; unread.set(dir, e) }
  const each = async (dirs: string[], f: (dir: string) => Promise<void>): Promise<void> => { for (let i = 0; i < dirs.length; i += 8) await Promise.all(dirs.slice(i, i + 8).map(f)) }
  const read = async (dir: string): Promise<void> => {
    let settings: Setting[]
    try { settings = (await settingsAt(home, home, env, dir) ?? []).filter((s) => !own(s)) } catch (e) { return without(dir, e) }
    const linked = fs.existsSync(path.join(dir, 'commondir')) && !may.perWorktree && !settings.some((s) => PER_WORKTREE.test(s.key)) // then git leaves the setting out: it is that of the repository, as in a submodule, and not of this worktree
    const tree = linked ? undefined : settings.filter((s) => s.key === 'core.worktree').at(-1)?.value
    all.set(dir, settings)
    const perWorktree = /^(?:true|yes|on|[1-9]\d*)$/i.test(settings.filter((s) => s.key === 'extensions.worktreeconfig').at(-1)?.value ?? '')
    if (may.roam && !perWorktree && fs.existsSync(path.join(dir, 'config.worktree'))) throw new Error(`The repository ${nameOf(dir)} has settings in the file config.worktree that git leaves out now, and this command can make git use them, so nothing was run. Remove that file and ask again.`) // `git sparse-checkout` turns them on by itself
    const stop = inTheWay(dir, may, (file) => without(dir, new Unreadable(`${path.relative(home, file)} could not be read, so nothing was run. ${andAsk(home, 'Make it readable', dir)}`)))
    if (stop) throw new Error(`The repository ${nameOf(dir)} ${stop}, so nothing was run.`)
    if (may.roam) await noOtherNames(dir, home, env).catch((e) => without(dir, e))
    if (!tree) return
    const to = await fs.promises.realpath(path.isAbsolute(tree) ? tree : `${dir}/${tree}`).catch((e: NodeJS.ErrnoException) => {
      if (!['ENOENT', 'ENOTDIR'].includes(e.code ?? '')) throw new Error(`The folder that the repository ${nameOf(dir)} works in could not be checked, so nothing was run.`)
    })
    if (!to) return // git goes nowhere either
    try { from.push(resolveIn(home, to)) } catch { throw new Error(`The repository ${nameOf(dir)} works in a folder outside the Bot's computer, so nothing was run.`) }
    tops.set(dir, to)
  }
  /** Git comes to it by itself, or the command names it. A folder with a repository's files in it, as a commit can have, is not used otherwise. */
  const used = (dir: string): boolean => search.trees.has(dir) || at.includes(dir)
  /**
   * Git's own files must not be where git also writes working files: a pull or a checkout would change the settings after they were read. Only a folder named `.git` is safe from that.
   * True when the way to them goes over another working folder. That one can be replaced by a link to any place in the home.
   */
  const crosses = (): boolean => {
    const named = [...tops].filter(([dir]) => used(dir))
    for (const [dir, to] of named) if ([...all.keys(), ...unread.keys()].some((r) => under(to, r))) throw new Error(`The repository ${nameOf(dir)} works in a git folder because of its git setting core.worktree, so nothing was run. Change or remove that setting and ask again.`)
    const trees = [...new Set([...[...search.trees.values()].flatMap((t) => [...t]), ...named.map(([, to]) => to)].map(fold))]; let over = false
    for (const { name, way } of [...search.ways, ...named.map(([d]) => ({ name: path.relative(home, d), way: [d] }))]) for (const p of way.map(fold)) for (const t of trees) if (under(p, t)) {
      const n = partsOf(path.relative(t, p)).findIndex(isGitName)
      if (n < 0) throw new Error(`${name} has git read its own files from a working folder, where a pull or a checkout can change them, so nothing was run. Keep them in a folder named .git and ask again.`)
      over ||= n > 0
    }
    return over
  }
  for (let whole = may.roam; ; whole = true) {
    while (from.length) await each(await search.look(from.shift()!), read)
    if (!crosses() || whole) break
    from.push(home)
  }
  const stopAtUnread = (): void => { for (const [dir, e] of unread) if (used(dir) || (may.roam && at.some((d) => under(d, MODULE.exec(dir)![1]!)))) throw e } // otherwise nothing leads git there, and it would stop there by itself
  stopAtUnread()
  const trees = [...new Set([...[...search.trees.values()].flatMap((t) => [...t]), ...tops.values()])], out = [...search.links].filter(([, to]) => !under(to, home)).map(([l]) => l)
  const above = new Set<string>(); if (!may.named) for (const l of out) for (let p = path.dirname(l); under(p, home) && !above.has(p); p = path.dirname(p)) above.add(p)
  const folders = [...new Set([...at, ...trees, ...may.named ?? above])] // where a name in a setting, a note or a `git mv` can start. When that can be any folder: those from which it can go over a link out of the home
  for (const [dir, settings] of all) for (const s of settings) if (await readsOutside(s, home, folders, pace)) throw new Error(`The repository ${nameOf(dir)} has the git setting ${s.key}, which names a file outside the Bot's computer, or in a way that cannot be checked, so nothing was run. Remove it there and ask again.`)
  for (const { name, dir, folder } of search.notes) if (await outsideFrom(home, [dir, ...folders], folder, pace)) throw new Error(`${name} names a folder outside the Bot's computer, where git could write or delete files, so nothing was run. Remove it and ask again.`) // older versions of git go from the folder they work in
  const around = [...tops].map(([dir, to]) => ({ to, from: [dir, ...search.trees.get(dir) ?? []] })), worksIn = (f: string): string[] => around.filter((r) => !under(f, r.to) && r.from.some((d) => under(f, d))).map((r) => r.to)
  await checkMoves(home, may.moves?.map((m) => ({ ...m, sure: m.sure && may.named?.length === 0 })), folders, worksIn, may.named && [...trees, ...may.named], search.links, pace)
  const byName = new Map<string, string[]>() // empty when no link leads out of the home: git cannot get out through one then
  if (out.length) for (const l of search.links.keys()) { const n = fold(path.basename(l)), same = byName.get(n); if (same) same.push(l); else byName.set(n, [l]) }
  await each([...all.keys()], (dir) => checkIndex(home, dir, tops.has(dir) ? [tops.get(dir)!] : [...search.trees.get(dir) ?? []], may.named, byName, env, pace).catch((e) => without(dir, e)))
  stopAtUnread()
  return [...all.values()]
}

type Ask = (dir: string, ...args: string[]) => Promise<string[] | undefined>
/** The remotes that a push, fetch or pull without a name goes to from `dir`: the one that git says, or each it could be while there is no branch to ask for. */
async function unnamed(dir: string, { push, loose }: Trip, settings: Setting[], ask: Ask): Promise<string[]> {
  const set = (key: string) => settings.filter((s) => s.key === key).at(-1)?.value
  const remotes = [...new Set(settings.flatMap((s) => /^remote\.(.+)\.[^.]+$/s.exec(s.key)?.[1] ?? []))], head = (await ask(dir, 'symbolic-ref', '-q', 'HEAD'))?.[0]
  // For a fetch the setting itself: git's answer is empty when the branch names a remote and no branch there.
  const said = !head ? undefined : push ? (await ask(dir, 'for-each-ref', '--format=%(refname) %(push:remotename)', head))?.find((l) => l.startsWith(`${head} `))?.slice(head.length + 1) : set(`branch.${head.replace(/^refs\/heads\//, '')}.remote`) ?? ''
  if (said === undefined) return [...new Set(['origin', ...remotes, ...settings.filter((s) => /^(?:branch\..+\.(?:remote|pushremote)|remote\.pushdefault)$/s.test(s.key)).map((s) => s.value)])]
  const other = (push && set('remote.pushdefault')) || (remotes.length === 1 ? remotes[0]! : 'origin') // what git takes without a branch that says it. The only one: newer versions of git
  return [...new Set([said || other, ...(loose ? [other] : [])])]
}

/** A push of a name that git takes for another branch goes to that branch, not to the one that the card shows. */
const standsFor = (repository: string, name: string, branch: string): Error => new Error(`In the repository ${nameOf(repository)}, ${name.slice(0, 100)} stands for the branch ${branch.slice(11, 111)}, so nothing was run. Name that branch in the command, or remove the other name.`)
/** Stops a command that is not plain, so may push any name, when a name in the repository stands for a branch. */
async function noOtherNames(dir: string, home: string, env: Env): Promise<void> {
  const refs = await git([`--git-dir=${dir}`, `--work-tree=${home}`, 'for-each-ref', '--format=%(if)%(symref)%(then)%(refname) %(symref)%(end)'], home, { ...env, LC_ALL: 'C' }).catch((e: Error) => {
    if (NOT_ONE.test(e.message)) return ''
    throw notRead(e, home, dir, `The branches of the repository ${nameOf(dir)}`)
  })
  for (const l of refs.split('\n')) { const [name, to] = l.split(' '); if (to?.startsWith('refs/heads/')) throw standsFor(dir, name!, to) }
}
/** The same for the names in a plain command. */
async function namesAsShown(home: string, trips: Trip[], env: Env): Promise<void> {
  for (const { names = [], from } of trips) for (const f of names.length ? from : []) for (const name of names) {
    if (name === 'HEAD' || name === '@' || !under(real(f), home)) continue
    const full = await git(['rev-parse', '--symbolic-full-name', name, '--'], f, env).then((s) => s.split('\n')[0]!, () => '') // nothing there to send, or not a branch
    if (full.startsWith('refs/heads/') && ![name, `refs/${name}`, `refs/heads/${name}`].includes(full)) throw standsFor(real(f), name, full)
  }
}

/** An address git takes for a folder on this computer, not `https://...` or `host:path`. */
const isFolder = (url: string): boolean => /^file:\/\//i.test(url) || !/^[^/]*:/.test(url) || /^[a-z]:[\\/]/i.test(url)
/** Settings that send git to a remote by another way than its name. */
const DETOUR = /^(?:remotes\..+|remote\..+\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/s
/**
 * May a command use repositories on this computer (`true`), and if not, why, when there is something to say? Git itself is asked where each push, fetch and pull goes, with the settings the command gets.
 * It may when it is clear that every one goes to a web or ssh address, or to a folder in `sources` under that very name: a push also runs the hooks of the repository it goes to.
 */
async function foldersAllowed(home: string, trips: Trip[] | undefined, env: Env, sources: string[], theirs: Setting[]): Promise<true | string> {
  if (!trips) return 'Tabs cannot tell where this command goes. Ask for the push in a command of its own: git push <remote> <branch>.'
  const detour = trips.length ? theirs.find((s) => DETOUR.test(s.key)) : undefined
  if (detour) return `Tabs cannot tell where it goes, because a repository has the git setting ${detour.key.slice(0, 100)}.`
  const allowed = sources.flatMap((s) => [path.resolve(s), real(s)]).flatMap((s) => [s, path.join(s, '.git')])
  const ask: Ask = (dir, ...args) => git(args, dir, env).then((s) => s.split('\n').filter(Boolean), () => undefined)
  let folder = false
  for (const trip of trips) for (const f of trip.from) {
    const { push, to } = trip
    let dir: string
    try { dir = resolveIn(home, f) } catch { return 'It starts outside the Bot\'s computer.' }
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() || !await ask(dir, 'rev-parse', '--git-dir')) continue // no push can start here
    const settings = await settingsAt(home, dir, env) ?? []
    for (const name of to !== undefined ? [to] : await unnamed(dir, trip, settings, ask)) {
      let urls = await ask(dir, 'remote', 'get-url', ...(push ? ['--push'] : []), '--all', '--', name)
      if (!urls) { // not a remote of this repository, so an address: what git makes of it, unless a push could make something else of it
        if (to === undefined && name === 'origin' && !settings.some((s) => s.key === 'remote.origin.url')) continue // only git's default, and not there
        if (!push || !settings.some((s) => /^url\..*\.pushinsteadof$/s.test(s.key) || s.key === `remote.${name}.pushurl`)) urls = await ask(dir, 'ls-remote', '--get-url', '--', name)
      }
      if (!urls?.length) return 'Git could not say where it goes.'
      for (const url of urls.filter(isFolder)) {
        const plain = /^file:\/\/[^%]*$/.test(url) ? url.slice(7) : url
        if (!allowed.includes(plain.replace(/(?<=.)\/$/, ''))) return `Here it can go to the folder ${url.slice(0, 150)}.`
        folder = true
      }
    }
  }
  return folder || ''
}

/** Git reads settings from the environment last, so these win. */
const asEnv = (pairs: [string, string][]): Env => ({ GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) })
/** More settings than this do not fit into the environment of a process everywhere. */
const PAIRS_MAX = 256 * 1024

/**
 * What the environment of an approved command gets on top of `env`, and what is said after git's own message when it was kept from a folder. `sources`: the repositories on this computer that the owner allowed the Bot to clone.
 * Throws, so that nothing runs, when a repository it can come to cannot be checked.
 */
export async function approvedGit(env: Env, homeDir: string, cwd: string, command: string, sources: string[]): Promise<{ env: Env; note: (output: string) => string }> {
  const home = real(homeDir), start = real(cwd), steps = plainSteps(command), trips = tripsOf(steps, start), allowed = sources.map(real)
  const base: Env = { GIT_CEILING_DIRECTORIES: path.dirname(home), GIT_PROXY_COMMAND: '' } // git looks for a repository in the home, not around it; core.gitProxy: the first one set counts, so it cannot be emptied as a setting
  const reads = { ...env, ...base }, words = steps ?? segments(command), at = foldersOf(home, start, words, !!steps, allowed)
  const here: Setting[][] = []
  for (const d of at) here.push(await settingsAt(home, d, reads) ?? [])
  // a command that is not plain can go anywhere in the home, and do anything there
  const runs = (...subs: string[]): boolean => !trips || !!steps?.some((w) => w[0] === 'git' && subs.some((s) => w.includes(s)))
  const may = { push: !trips || trips.some((t) => t.push), rebase: runs('rebase'), goesOn: runs('rebase', 'cherry-pick', 'revert'), roam: !trips, named: trips ? [] : workFolders(home, at, steps, words), moves: movesOf(command, steps, !!trips, start), perWorktree: !trips && words.flat().some((w) => PER_WORKTREE.test(w)) }
  const owner = here[0]!.filter(own), each = [...here.map((h) => h.filter((s) => !own(s))), ...await repositorySettings(home, trips ? at : [...at, home], reads, allowed, may)]
  const theirs = each.flat(), off = new Map<string, [string, string][]>()
  for (const settings of each) for (const [k, v] of execPairsOf(settings.map((s) => `${s.scope}\0${s.key}\0`).join(''))) {
    // Without its filter, git stops at a file that requires one, and does not store it as it is. A pack program that was not refused is git's own; to name it would make a remote.
    if (!/^(?:filter\..*\.required|remote\..+\.(?:receive|upload)pack)$/s.test(k)) off.set(k, [[k, v], ...ownersFor(owner, k)])
  }
  for (const s of theirs) { const r = replaced(s, owner); if (r.length) off.set(s.key, r) }
  const defaults = [...owner, ...theirs].filter((s) => s.key === 'push.default').map((s) => s.value), ofOwner = ownersFor(owner, 'push.default').at(-1)?.[1] ?? ''
  const pairs: [string, string][] = [...[...off.values()].flat(), ...HARDEN.fixed.filter(([k, v]) => v && !k.startsWith('remote.')), // the empty ones only matter where a repository sets them
    ...owner.filter((s) => SIGNING.test(s.key)).map((s): [string, string] => [s.key, s.value]), ['push.recurseSubmodules', 'no'],
    ['rerere.enabled', 'false'], // it copies the files that a list in the git folder names, and reads them through links
    ...(defaults.every((v) => ONE_BRANCH.includes(v)) ? [] : [['push.default', ONE_BRANCH.includes(ofOwner) ? ofOwner : 'simple'] as [string, string]]),
    ['safe.bareRepository', 'explicit'], // a folder in a commit can look like a repository, with settings that nobody read
    // An empty helper clears the list, and the owner's own helpers follow, those for one site too (what `gh auth setup-git` writes).
    ['core.sshCommand', ownersFor(owner, 'core.sshcommand').at(-1)?.[1] || 'ssh'], ['credential.helper', ''], ...owner.filter((s) => /^credential\.(.+\.)?helper$/s.test(s.key)).map((s): [string, string] => [s.key, s.value])]
  if (pairs.reduce((n, [k, v]) => n + k.length + v.length, 0) > PAIRS_MAX) throw new Error('The Bot\'s repositories have too many git settings to switch off, so nothing was run.')
  const checks = { ...reads, ...asEnv(pairs) }
  await namesAsShown(home, trips ?? [], checks)
  const folders = await foldersAllowed(home, trips, checks, sources, theirs)
  if (folders === true) pairs.push(['fetch.recurseSubmodules', 'false'], ['submodule.recurse', 'false'], ['fetch.all', 'false']) // the addresses of submodules, and of remotes that the command does not name, were not asked for
  return {
    env: { ...base, ...asEnv(pairs), GIT_ALLOW_PROTOCOL: `http:https:ssh:git${folders === true ? ':file' : ''}` },
    note: (output) => [
      ...(/transport 'file' not allowed/.test(output) ? [`An approved push goes to a web or ssh address, or to a repository on this computer that the owner allowed as a clone source, not to a folder on the Bot's computer. A fetch, a pull and a clone follow the same rule. ${folders === true ? '' : folders}`.trimEnd()] : []),
      ...(/(?:clean|smudge) filter '.*' failed/.test(output) ? ['The filter programs that a Bot\'s repository sets up are off in an approved command. A file that must go through one was not stored or written.'] : []),
      ...(/cannot use bare repository/.test(output) ? ['An approved command uses a repository without a working folder only when it names it: git --git-dir=<folder>.'] : []),
    ].map((l) => `\n${l}\n`).join(''),
  }
}
