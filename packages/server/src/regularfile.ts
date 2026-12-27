import fs from 'node:fs'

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

/**
 * Runs `f` with a name for the folder at exactly `dir` (a full path with no links) that goes on meaning that folder while `f` runs, whatever happens to the names above it.
 * Only Linux can name an open folder. Elsewhere `f` gets `dir` itself, checked just before.
 */
export function inFolder<T>(dir: string, f: (at: string) => T): T {
  const fd = fs.openSync(dir, C.O_RDONLY | (C.O_DIRECTORY ?? 0) | (NOFOLLOW_ANY || (C.O_NOFOLLOW ?? 0)))
  try {
    const st = fs.fstatSync(fd), at = `/proc/self/fd/${fd}`
    if (!st.isDirectory() || !isAt(fd, st, dir)) throw new Error('Not a plain folder in its own place')
    return f(process.platform === 'linux' && fs.existsSync(at) ? at : dir)
  } finally { fs.closeSync(fd) }
}
