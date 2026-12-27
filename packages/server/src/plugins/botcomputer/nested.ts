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

/**
 * Looks for repositories in the Bot's home. Each call returns the git folders (`x/.git`, a bare repository, the folder git keeps for a submodule or a worktree) in and below `start` that no call returned before.
 * Links are followed. Throws when there is too much to look through, or a folder cannot be read. Folders outside the home are not entered: nothing there is the Bot's.
 */
export function repositorySearch(home: string): (start: string) => Promise<string[]> {
  const seen = new Set<string>(), found = new Set<string>()
  /** Reads one folder; returns the ones to read next. */
  const look = async (dir: string): Promise<string[]> => {
    const entries = await orAbsent(fs.promises.readdir(dir, { withFileTypes: true })) ?? []
    const names = entries.map((e) => e.name.toLowerCase()), next: (string | undefined)[] = []
    if (names.includes('head') && (names.includes('objects') || names.includes('commondir'))) {
      found.add(dir)
      next.push(await pointedTo(path.join(dir, 'commondir'), /^(.+)$/s))
    }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) next.push(path.join(dir, text(e.name)))
      if (e.isSymbolicLink()) next.push(await fs.promises.realpath(path.join(dir, text(e.name))).catch(() => undefined)) // one that leads nowhere for us does so for git
      if (!e.isDirectory() && e.name.toLowerCase() === '.git') next.push(await pointedTo(p, /^gitdir: (.+)$/s))
    }
    return next.filter((d): d is string => !!d)
  }
  return async (start) => {
    const before = new Set(found)
    for (let level = [real(start)]; level.length;) {
      const todo = [...new Set(level)].filter((d) => under(d, home) && !seen.has(d))
      level = []
      for (let i = 0; i < todo.length; i += AT_ONCE) {
        const some = todo.slice(i, i + AT_ONCE)
        for (const d of some) seen.add(d)
        if (seen.size > SEARCH.folders) throw new Error(`There are more than ${SEARCH.folders} folders to check for git repositories, so nothing was run.`)
        for (const more of await Promise.all(some.map((d) => look(d).catch((e) => { throw new Error(`${path.relative(home, d) || 'The home folder'} could not be checked for git repositories (${codeOf(e) || 'unreadable'}), so nothing was run.`) })))) level.push(...more)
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
