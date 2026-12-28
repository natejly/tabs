import fs from 'node:fs'
import path from 'node:path'
import { readPlain } from '../../regularfile.js'
import { real } from '../claude-code/realpath.js'
import { under } from '../claude-code/secretpaths.js'

// Git goes into a repository that lies inside another one by itself (a submodule, a folder with its own `.git`), also into one that is not checked out. So the rules for an approved command need all of them.

/**
 * How much is looked through before an approved command. Far more than a checkout with its packages holds; past it the command does not run.
 * `ways`: files and links that lead to git's own files, each compared with every working folder. `lookups`: what is followed on the disk one after another, see paced.
 */
export const SEARCH = { folders: 100_000, repositories: 200, ways: 1_000, lookups: 200_000 }
/** To be awaited in a long loop, so that the server gets to its other work in between. `lookups`: how many places on the disk come next. */
export function paced(): (lookups?: number) => Promise<void> {
  let n = 0, turns = 0
  return async (lookups = 1) => {
    if ((n += lookups) > SEARCH.lookups) throw new Error('There are too many links and file names to follow in the Bot\'s repositories, so nothing was run.')
    if ((turns += lookups || 1) >= 200) { turns = 0; await new Promise<void>((r) => { setImmediate(r) }) }
  }
}
/** Folders read at the same time. */
const AT_ONCE = 64

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? ''
/** `undefined` for what is not there, or gone since its name was read: git finds nothing there either. */
const orAbsent = async <T>(p: Promise<T>): Promise<T | undefined> => { try { return await p } catch (e) { if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(codeOf(e))) return undefined; throw e } }
/** Names are bytes on disk. One that is not text cannot be given to git, so it cannot be checked. */
function text(name: string): string { if (name.includes('\uFFFD')) throw Object.assign(new Error('name'), { code: 'a name in it is not valid text' }); return name }
/** The start of the text in a file, also through a link. Undefined when there is no file: git reads only a file here. */
const startOf = async (file: string, max = 8192): Promise<string | undefined> => ((await orAbsent(fs.promises.stat(file)))?.isFile() ? orAbsent((async () => readPlain(file, max))()) : undefined)
/** The path that a file in `dir` names. Not path.join: a `..` after a link goes up from where the link leads. */
const from = (dir: string, to: string): string => (path.isAbsolute(text(to)) ? to : `${dir}/${to}`)
/** The names in a path. A backslash is a letter like any other, except on Windows. */
export const partsOf = (p: string): string[] => p.split(process.platform === 'win32' ? /[\\/]/ : '/')
/** The same for every spelling that a disk can take for one name. */
export const fold = (p: string): string => p.normalize('NFC').toLowerCase()
export const isGitName = (name: string): boolean => fold(name) === '.git'
/** Every link on the way that `p` names, by its own place, and then where that way ends, also when nothing is there yet. */
function wayOf(p: string): string[] {
  const way: string[] = []; let at = path.parse(p).root, left = partsOf(p.slice(at.length))
  while (left.length && way.length < 40) {
    const n = left.shift()!, next = path.join(at, n) // `..` goes up from where the links before it lead
    let to: string | undefined
    try { if (n && n !== '.' && n !== '..') to = fs.readlinkSync(next) } catch { /* not a link */ }
    if (to === undefined) { at = next; continue }
    way.push(next); if (path.isAbsolute(to)) at = path.parse(to).root
    left = [...partsOf(to), ...left]
  }
  return [...way, at]
}

/** Is the folder a git repository, or in one? For a folder outside the home. */
export function inRepository(dir: string): boolean {
  const has = (d: string, name: string): boolean => fs.existsSync(path.join(d, name))
  for (let d = dir; ; d = path.dirname(d)) {
    if (has(d, '.git') || (has(d, 'HEAD') && (has(d, 'objects') || has(d, 'commondir')))) return true
    if (d === path.dirname(d)) return false
  }
}

/** Something found that no approved command may come to. Its message is for the owner. */
class Stop extends Error {}
/** A folder that git keeps for a submodule in the repository around it, also after the submodule was removed. The first group is that repository. */
export const MODULE = /^(.+?)[\\/]\.git[\\/](?:worktrees[\\/][^\\/]+[\\/])?modules[\\/]/i
/** Something that git cannot read either, so it does nothing with it. */
export class Unreadable extends Error {}
/** The end of a message about something in the git folder `dir` that cannot be read: what to do. */
export const andAsk = (home: string, what: string, dir: string): string => `${what}${MODULE.test(dir) ? `, or remove the folder ${path.relative(home, dir)} when the submodule is gone,` : ''} and ask again.`
/** The user may not open it, so nothing that the user starts can. */
export const isShut = (e: unknown): boolean => ['EACCES', 'EPERM'].includes(codeOf(e))
/** A folder to read. `git`: it is, or is in, a git folder. `idle`: it is one of IDLE there. `link`: it is outside the home, and this link in the home leads there. */
interface Place { dir: string; git?: boolean; idle?: boolean; link?: string }
/** Folders of a git folder that an approved command takes no settings from: hooks are off, and `info` has patterns and the names of filters, which are off too. */
const IDLE = ['hooks', 'info']
/** Files that git names after what is in them (`objects/ab/...`): there can be very many, and nobody pushes one. */
const HASH = /[\\/][0-9a-f]{2}[\\/][0-9a-f]{38,}$/
/** What a file holds that git takes for another name of a branch, or of what is checked out. The spaces can be longer than what was read. */
const OTHER_NAME = /^ref:\s*(?:refs\/heads\/(\S*)|(\S*\bHEAD)\s*$|$)/

/** What was found so far. */
export interface Search {
  /** The git folders (`x/.git`, a bare repository, the folder git keeps for a submodule or a worktree) in and below `start` that no call returned before. */
  look(start: string): Promise<string[]>
  /** For a git folder, the folders with a `.git` that leads to it: git works there, unless its settings name another. */
  trees: Map<string, Set<string>>
  /** Links in the home that lead somewhere, and where. */
  links: Map<string, string>
  /** How git gets from one place to its own files in another (a link in a git folder, a `.git` that is a file or a link): what says so, and each place on the way that it names. */
  ways: { name: string; way: string[] }[]
  /** For a command that can go anywhere: what each `gitdir` file, which git keeps for a worktree, says that the folder of the worktree is. `dir`: where the file is. */
  notes: { name: string; dir: string; folder: string }[]
  /** Folders that git keeps for a submodule with something in them that the user may not open, and the message about it. Only a command that comes to one has to stop. */
  unread: Map<string, Unreadable>
}

/**
 * Looks for repositories in the Bot's home. Links are followed. Throws when there is too much to look through, when a folder cannot be read, and when git would go on outside the home: a git folder, a repository or
 * a store of objects that is there, or a link in a git folder, through which git reads and writes.
 * `far`: for a command that can go anywhere. A link out of the home is looked through as well, otherwise only the folder it names is checked; and a file in a git folder may not be another name for a branch. A link may lead to one of `sources`, the owner's own repositories.
 */
export function repositorySearch(home: string, far: boolean, sources: string[]): Search {
  const seen = new Map<string, number>(), found = new Set<string>(), as = (p: Place): number => (!p.git ? 0 : p.idle ? 1 : 2) // seen: what it was read as. One that turns out to be more than that is read again
  const trees: Search['trees'] = new Map(), links: Search['links'] = new Map(), ways: Search['ways'] = [], notes: Search['notes'] = [], unread: Search['unread'] = new Map()
  const nameIn = (p: string): string => path.relative(home, p) || 'the home folder'
  const worksIn = (git: string, tree: string): void => { trees.set(git, (trees.get(git) ?? new Set()).add(tree)) }
  const notRead = (p: string, e: unknown): string => `${p === home ? 'The home folder' : nameIn(p)} could not be checked for git repositories (${codeOf(e) || 'unreadable'}), so nothing was run.`
  /** Goes on without `p`, which is `dir` or a file in it, when it is shut and in what git keeps for a submodule. */
  const without = (dir: string, p: string, e: unknown): undefined => {
    if (!isShut(e) || !MODULE.test(dir)) throw e
    let kept = dir
    for (let d = dir; MODULE.test(d); d = path.dirname(d)) if (found.has(d)) { kept = d; break }
    if (!unread.has(kept)) unread.set(kept, new Unreadable(`${notRead(p, e)} ${andAsk(home, 'Make it readable', kept)}`))
  }
  const textIn = async (dir: string, name: string, max?: number): Promise<string | undefined> => { const p = path.join(dir, name); try { return await startOf(p, max) } catch (e) { return without(dir, p, e) } }
  /** Reads one folder; returns the ones to read next. */
  const look = async ({ dir, git, idle, link }: Place): Promise<Place[]> => {
    const entries = await orAbsent(fs.promises.readdir(dir, { withFileTypes: true })).catch(async (e) => {
      if (await fs.promises.access(dir, fs.constants.X_OK).then(() => true, () => false)) throw e // git can go into it without a list of what is there
      return without(dir, dir, e)
    }) ?? []
    const names = entries.map((e) => e.name.toLowerCase()), next: Place[] = [], repository = names.includes('head') && (names.includes('objects') || names.includes('commondir'))
    if (link && (repository || names.includes('.git'))) throw new Stop(`${link} leads to a git repository outside the Bot's computer`)
    const pointer = async (p: string, head: RegExp): Promise<string | undefined> => {
      const named = head.exec((await textIn(dir, path.basename(p)))?.replace(/[\r\n]+$/, '') ?? '')?.[1]
      if (!named) return undefined
      const to = await orAbsent(fs.promises.realpath(from(dir, named)))
      if (to && !under(to, home)) throw new Stop(`${nameIn(p)} names a git folder outside the Bot's computer`)
      ways.push({ name: nameIn(p), way: [...wayOf(from(dir, named)), to ?? ''] })
      if (to) next.push({ dir: to })
      return to
    }
    if (names.includes('.git') && partsOf(path.relative(home, dir)).some(isGitName)) throw new Stop(`${nameIn(dir)} is a working folder in a git folder`)
    if (repository) { found.add(dir); git = true; if (isGitName(path.basename(dir))) worksIn(dir, path.dirname(dir)); await pointer(path.join(dir, 'commondir'), /^(.+)$/s) }
    if (git && names.includes('alternates') && path.basename(dir) === 'info') { // folders with more objects: what is in them can be pushed
      const file = path.join(dir, 'alternates'), list = await textIn(dir, 'alternates', 65_536) ?? ''
      for (const l of list.split('\n').filter((x) => x && !x.startsWith('#'))) {
        const to = await orAbsent(fs.promises.realpath(from(path.dirname(dir), l)))
        if (l.startsWith('"') || list.length >= 65_536 || (to && ![home, ...sources].some((s) => under(to, s)))) throw new Stop(`${nameIn(file)} names objects outside the Bot's computer, or in a way that cannot be checked`)
        ways.push({ name: nameIn(file), way: [...wayOf(from(path.dirname(dir), l)), to ?? ''] })
        if (to && under(to, home)) next.push({ dir: to, git: true })
      }
    }
    if (far && names.includes('gitdir')) { // git needs nothing else beside it to write a file where it says
      const folder = (await textIn(dir, 'gitdir'))?.trimEnd().replace(/\/\.git$/, '')
      if (folder) notes.push({ name: nameIn(path.join(dir, 'gitdir')), dir, folder: text(folder) })
    }
    for (const e of entries) {
      const p = path.join(dir, e.name), still = idle || (repository && IDLE.includes(e.name))
      let to: string | undefined
      if (e.isDirectory()) next.push({ dir: path.join(dir, text(e.name)), git, idle: still, link })
      else if (e.isSymbolicLink()) {
        to = await fs.promises.realpath(path.join(dir, text(e.name))).catch(() => undefined) // one that leads nowhere for us does so for git, unless git writes there
        if (git && !(to && under(to, home))) throw new Stop(`${nameIn(p)} is a link in a git folder that leads ${to ? 'outside the Bot\'s computer' : 'to nothing'}`)
        if (to && !link) links.set(p, to)
        if ((git && !still) || isGitName(e.name)) ways.push({ name: nameIn(p), way: [...wayOf(p), to ?? ''] })
        if (to && under(to, home)) next.push({ dir: to, git, idle: still })
        else if (to && !sources.some((s) => under(to!, s)) && fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()) {
          if (inRepository(to)) throw new Stop(`${link ?? nameIn(p)} leads to a git repository outside the Bot's computer`)
          if (far) next.push({ dir: to, link: link ?? nameIn(p) })
        }
      }
      if (!e.isDirectory() && isGitName(e.name)) { const at = await pointer(p, /^gitdir: (.+)$/s) ?? to; if (at) worksIn(at, dir) }
      if (far && git && (e.isFile() || e.isSymbolicLink()) && !HASH.test(p) && !(repository && e.name === 'HEAD')) {
        const says = to && fs.readlinkSync(p).startsWith('refs/') ? `ref: ${fs.readlinkSync(p)}` : await textIn(dir, text(e.name)), m = OTHER_NAME.exec(says ?? '')
        if (m) throw new Stop(`${nameIn(p)} stands for the branch ${(m[1] ?? m[2] ?? '').slice(0, 100)}`)
      }
    }
    return next
  }
  return { trees, links, ways, notes, unread, look: async (start) => {
    const before = new Set(found)
    for (let level: Place[] = [{ dir: real(start) }]; level.length;) {
      const todo: Place[] = []
      for (const p of level) if (as(p) > (seen.get(p.dir) ?? -1)) { seen.set(p.dir, as(p)); todo.push(p) }
      if (seen.size > SEARCH.folders) throw new Error(`There are more than ${SEARCH.folders} folders to check for git repositories, so nothing was run.`)
      level = []
      for (let i = 0; i < todo.length; i += AT_ONCE) {
        for (const more of await Promise.all(todo.slice(i, i + AT_ONCE).map((p) => look(p).catch((e) => {
          if (e instanceof Stop) throw new Error(`${e.message}, so nothing was run. Remove it and ask again.`)
          if (p.link) throw new Error(`The folder ${p.dir}, where ${p.link} leads, could not be checked for git repositories (${codeOf(e) || 'unreadable'}), so nothing was run.`)
          const at = (e as NodeJS.ErrnoException).path, file = at && path.dirname(at) === p.dir ? at : p.dir
          throw new Error(`${notRead(file, e)}${isShut(e) ? ` ${andAsk(home, 'Make it readable', p.dir)}` : ''}`)
        })))) level.push(...more)
        if (found.size > SEARCH.repositories) throw new Error(`There are more than ${SEARCH.repositories} git repositories to check, so nothing was run.`)
        if (ways.length > SEARCH.ways) throw new Error(`There are more than ${SEARCH.ways} files and links that lead to a git folder, so nothing was run.`)
      }
    }
    return [...found].filter((d) => !before.has(d))
  } }
}

/** Where git's work in `dir` can start: the highest folder at or above it, in the home, that is a repository. `dir` itself when there is none. */
export function topOf(home: string, dir: string): string {
  let top = dir
  for (let d = dir; under(d, home); d = path.dirname(d)) if (['.git', 'HEAD'].some((n) => fs.existsSync(path.join(d, n)))) top = d
  return top
}
