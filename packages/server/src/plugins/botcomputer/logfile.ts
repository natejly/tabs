import fs from 'node:fs'
import path from 'node:path'
import { openRegular } from '../../regularfile.js'

const { O_RDONLY, O_WRONLY, O_APPEND, O_CREAT, O_EXCL } = fs.constants

// Every read, trim and write of a Bot computer's process logs. Only regular files inside the log folder count. `file` comes from logFile(): the log folder is spelled without links.

/** The last `bytes` of a log, and whether there was more; undefined when there is no such log. */
export function readTail(file: string, bytes: number): { text: string; cut: boolean } | undefined {
  try {
    const fd = openRegular(file, O_RDONLY)
    try {
      const size = fs.fstatSync(fd).size, buf = Buffer.alloc(Math.min(size, bytes))
      const n = fs.readSync(fd, buf, 0, buf.length, size - buf.length)
      return { text: buf.toString('utf8', 0, n), cut: size > buf.length }
    } finally { fs.closeSync(fd) }
  } catch { return undefined }
}

/** Empties a log that has grown past `max` bytes. A process that is still writing goes on in the same file. */
export function trimLog(file: string, max: number): void {
  try {
    const fd = openRegular(file, O_WRONLY)
    try { if (fs.fstatSync(fd).size > max) fs.ftruncateSync(fd, 0) } finally { fs.closeSync(fd) }
  } catch { /* no log */ }
}

/** The log folder as a plain folder: anything else at its name is removed (a link itself, never what it names). */
export function ensureLogs(dir: string): void {
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return
  fs.rmSync(dir, { force: true })
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
}

/** A new, empty log to append to. Whatever had its name is removed first. The caller closes it. */
export function createLog(file: string): number {
  ensureLogs(path.dirname(file))
  fs.rmSync(file, { force: true, recursive: true })
  return openRegular(file, O_WRONLY | O_APPEND | O_CREAT | O_EXCL)
}

/** Replaces a log's text (the output a linked computer sent). */
export function writeLog(file: string, text: string): void {
  const fd = createLog(file)
  try { fs.writeFileSync(fd, text) } finally { fs.closeSync(fd) }
}
