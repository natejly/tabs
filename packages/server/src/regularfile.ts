import fs from 'node:fs'
import path from 'node:path'

const C = fs.constants
/** macOS (11+): the open refuses a link at any part of the path. Used alone: together with O_NOFOLLOW it no longer covers the folders. */
const NOFOLLOW_ANY = process.platform === 'darwin' ? 0x20000000 : 0

/** Is the open file the one that lives at `file`? Linux names an open file itself; elsewhere the path is compared with what opened. */
function isAt(fd: number, st: fs.Stats, file: string): boolean {
  if (process.platform === 'linux') { try { return fs.readlinkSync(`/proc/self/fd/${fd}`) === file } catch { /* no /proc here: compare below */ } }
  const at = fs.lstatSync(file, { throwIfNoEntry: false })
  return !!at && at.ino === st.ino && at.dev === st.dev && fs.realpathSync(file) === file
}

/**
 * Opens a regular file at exactly `file`: a full path with no links in it (a realpath, or a name joined to one). Throws for anything else that is there now.
 * The open comes first and every question is asked of the open file, so what was checked is what is used. It never follows a link and never waits for a pipe.
 * `hardLinks`: also take a file with more than one name. The caller closes the descriptor.
 */
export function openRegular(file: string, flags: number, o: { mode?: number; hardLinks?: boolean } = {}): number {
  const base = flags | (flags & C.O_EXCL ? 0 : C.O_NONBLOCK ?? 0) // a file made here cannot be a pipe
  const plain = base | (C.O_NOFOLLOW ?? 0), mode = o.mode ?? 0o600
  let fd: number
  try { fd = fs.openSync(file, NOFOLLOW_ANY ? base | NOFOLLOW_ANY : plain, mode) } catch (e) {
    if (!NOFOLLOW_ANY || (e as NodeJS.ErrnoException).code !== 'EINVAL') throw e
    fd = fs.openSync(file, plain, mode) // a macOS without the flag: the check below still applies
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || (st.nlink > 1 && !o.hardLinks) || !isAt(fd, st, file)) throw new Error('Not a regular file in its own folder')
    return fd
  } catch (e) { fs.closeSync(fd); throw e }
}

/** The start of a regular file as text, at most `max` bytes. A link is followed to where it leads now; anything that is not a file (a pipe, a device) throws at once. */
export function readPlain(file: string, max: number): string {
  const fd = openRegular(fs.realpathSync(file), C.O_RDONLY, { hardLinks: true })
  try {
    const b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, max))
    return b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0))
  } finally { fs.closeSync(fd) }
}

/** Opens the folder at `dir` (never through a link at its own name) and runs `f` with a name that keeps meaning it. `exact`: the path above it is checked too. */
function hold<T>(dir: string | Buffer, exact: boolean, f: (at: string) => T): T {
  const fd = fs.openSync(dir, C.O_RDONLY | (C.O_DIRECTORY ?? 0) | (NOFOLLOW_ANY || (C.O_NOFOLLOW ?? 0)))
  try {
    const st = fs.fstatSync(fd), at = `/proc/self/fd/${fd}`
    if (!st.isDirectory() || (exact && !isAt(fd, st, String(dir)))) throw new Error('Not a plain folder in its own place')
    return f(process.platform === 'linux' && fs.existsSync(at) ? at : String(dir))
  } finally { fs.closeSync(fd) }
}

/**
 * Runs `f` with a name for the folder at exactly `dir` (a full path with no links) that goes on meaning that folder while `f` runs, whatever happens to the names above it.
 * Only Linux can name an open folder. Elsewhere `f` gets `dir` itself, checked just before.
 */
export const inFolder = <T>(dir: string, f: (at: string) => T): T => hold(dir, true, f)
/** The same for a folder inside one that is held already: `p` is the name `f` got there, plus one more. */
export const inHeld = <T>(p: string | Buffer, f: (at: string) => T): T => hold(p, false, f)

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? ''
/** A folder that another process is changing gives one of these: look again at what is there now. */
const CHANGED = ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENOTEMPTY', 'EEXIST']
/**
 * Removes what `p` names (one name in a held folder) with everything in it, and a link but never what it leads to. Each folder is held open while it is emptied.
 * `tries`: how often, in all, a folder that keeps changing is looked at again. Names are bytes: not every one is valid text.
 */
export function removeHeld(p: string | Buffer, tries = { left: 100 }): void {
  for (;;) {
    try { return fs.unlinkSync(p) } catch (e) { if (codeOf(e) === 'ENOENT') return; if (!['EISDIR', 'EPERM'].includes(codeOf(e))) throw e } // a folder: EISDIR, or EPERM on macOS
    try {
      inHeld(p, (at) => { for (const n of fs.readdirSync(at, { encoding: 'buffer' })) removeHeld(Buffer.concat([Buffer.from(at + path.sep), n]), tries) })
      return fs.rmdirSync(p)
    } catch (e) { if (!CHANGED.includes(codeOf(e)) || tries.left-- <= 0) throw e }
  }
}
/** Removes the file, link or folder at exactly `abs` (a full path with no links above its last name). A missing one is nothing to remove. */
export function removeTree(abs: string): void {
  try { inFolder(path.dirname(abs), (at) => removeHeld(path.join(at, path.basename(abs)))) } catch (e) { if (codeOf(e) !== 'ENOENT') throw e }
}
