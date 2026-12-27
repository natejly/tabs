import fs from 'node:fs'
import path from 'node:path'
import { readPlain } from '../../regularfile.js'
import { real } from '../claude-code/realpath.js'
import { under } from '../claude-code/secretpaths.js'

// Git goes into a repository that lies inside another one by itself (a submodule, a folder with its own `.git`), also into one that is not checked out. So the rules for an approved command need all of them.

/** How much is looked through before an approved command. Far more than a checkout with its packages holds; past it the command does not run. */
export const SEARCH = { folders: 100_000, repositories: 200 }
/** Folders read at the same time. */
const AT_ONCE = 64

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? ''
/** `undefined` for what is not there, or gone since its name was read: git finds nothing there either. */
const orAbsent = async <T>(p: Promise<T>): Promise<T | undefined> => { try { return await p } catch (e) { if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(codeOf(e))) return undefined; throw e } }
/** Names are bytes on disk. One that is not text cannot be given to git, so it cannot be checked. */
function text(name: string): string { if (name.includes('\uFFFD')) throw Object.assign(new Error('name'), { code: 'a name in it is not valid text' }); return name }
/** The folder that a git pointer file names (`.git` holding `gitdir: x`, `commondir` holding `x`), from the folder it is in. */
async function pointedTo(file: string, head: RegExp): Promise<string | undefined> {
  if (!(await orAbsent(fs.promises.stat(file)))?.isFile()) return undefined // git reads only a file here
  const to = head.exec(await orAbsent((async () => readPlain(file, 8192).replace(/[\r\n]+$/, ''))()) ?? '')?.[1]
  return to ? orAbsent(fs.promises.realpath(path.isAbsolute(text(to)) ? to : `${path.dirname(file)}/${to}`)) : undefined // not path.join: a `..` after a link goes up from where the link leads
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
/** A folder to read. `git`: it is, or is in, a git folder. `link`: it is outside the home, and this link in the home leads there. */
interface Place { dir: string; git?: boolean; link?: string }

/**
 * Looks for repositories in the Bot's home. Each call returns the git folders (`x/.git`, a bare repository, the folder git keeps for a submodule or a worktree) in and below `start` that no call returned before.
 * Links are followed. Throws when there is too much to look through, when a folder cannot be read, and when git would go on outside the home: a git folder or a repository that is there, or a link in a git folder, through which git reads and writes.
 * `far`: a link out of the home is looked through as well. Otherwise only the folder it names is checked, for a command that goes to no folder below it. A link may lead to one of `sources`, the owner's own repositories.
 */
export function repositorySearch(home: string, far: boolean, sources: string[]): (start: string) => Promise<string[]> {
  const seen = new Map<string, boolean>(), found = new Set<string>() // seen: was it read as part of a git folder?
  const nameIn = (p: string): string => path.relative(home, p) || 'the home folder'
  /** Reads one folder; returns the ones to read next. */
  const look = async ({ dir, git, link }: Place): Promise<Place[]> => {
    const entries = await orAbsent(fs.promises.readdir(dir, { withFileTypes: true })) ?? []
    const names = entries.map((e) => e.name.toLowerCase()), next: Place[] = [], repository = names.includes('head') && (names.includes('objects') || names.includes('commondir'))
    if (link && (repository || names.includes('.git'))) throw new Stop(`${link} leads to a git repository outside the Bot's computer`)
    const pointer = async (p: string, head: RegExp): Promise<void> => {
      const to = await pointedTo(p, head)
      if (to && !under(to, home)) throw new Stop(`${nameIn(p)} names a git folder outside the Bot's computer`)
      if (to) next.push({ dir: to })
    }
    if (repository) { found.add(dir); git = true; await pointer(path.join(dir, 'commondir'), /^(.+)$/s) }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) next.push({ dir: path.join(dir, text(e.name)), git, link })
      else if (e.isSymbolicLink()) {
        const to = await fs.promises.realpath(path.join(dir, text(e.name))).catch(() => undefined) // one that leads nowhere for us does so for git, unless git writes there
        if (git && !(to && under(to, home))) throw new Stop(`${nameIn(p)} is a link in a git folder that leads ${to ? 'outside the Bot\'s computer' : 'to nothing'}`)
        if (to && under(to, home)) next.push({ dir: to, git })
        else if (to && !sources.some((s) => under(to, s)) && fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()) {
          if (inRepository(to)) throw new Stop(`${link ?? nameIn(p)} leads to a git repository outside the Bot's computer`)
          if (far) next.push({ dir: to, link: link ?? nameIn(p) })
        }
      }
      if (!e.isDirectory() && e.name.toLowerCase() === '.git') await pointer(p, /^gitdir: (.+)$/s)
    }
    return next
  }
  return async (start) => {
    const before = new Set(found)
    for (let level: Place[] = [{ dir: real(start) }]; level.length;) {
      const todo: Place[] = []
      for (const p of level) if (!seen.has(p.dir) || (p.git && !seen.get(p.dir))) { seen.set(p.dir, !!p.git); todo.push(p) }
      if (seen.size > SEARCH.folders) throw new Error(`There are more than ${SEARCH.folders} folders to check for git repositories, so nothing was run.`)
      level = []
      for (let i = 0; i < todo.length; i += AT_ONCE) {
        for (const more of await Promise.all(todo.slice(i, i + AT_ONCE).map((p) => look(p).catch((e) => {
          if (e instanceof Stop) throw new Error(`${e.message}, so nothing was run. Remove it and ask again.`)
          throw new Error(`${p.link ? `The folder ${p.dir}, where ${p.link} leads,` : p.dir === home ? 'The home folder' : path.relative(home, p.dir)} could not be checked for git repositories (${codeOf(e) || 'unreadable'}), so nothing was run.`)
        })))) level.push(...more)
        if (found.size > SEARCH.repositories) throw new Error(`There are more than ${SEARCH.repositories} git repositories to check, so nothing was run.`)
      }
    }
    return [...found].filter((d) => !before.has(d))
  }
}

/** Where git's work in `dir` can start: the highest folder at or above it, in the home, that is a repository. `dir` itself when there is none. */
export function topOf(home: string, dir: string): string {
  let top = dir
  for (let d = dir; under(d, home); d = path.dirname(d)) if (['.git', 'HEAD'].some((n) => fs.existsSync(path.join(d, n)))) top = d
  return top
}
