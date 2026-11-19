import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { BotFile } from '@boathouse/protocol'
import { readBlob } from '../../uploads/blobs.js'
import type { ToolCtx } from '../../tools/types.js'
import { find, taint } from '../files/tools.js'

export const MAX_UPLOAD = 25 * 1_048_576
const KEEP_MS = 60 * 60_000

/** The Bot's own library file (or one of its crews') named by `name`: the same lookup and scope check as file_read, so a path outside the files folder is refused before anything is read. */
export function fileOf(c: ToolCtx, name: unknown): BotFile {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Name one of your library files in text, like reports/q3.pdf (file_list shows them).')
  const f = find(c, { path: name.trim() })
  if (f.size !== undefined && f.size > MAX_UPLOAD) throw new Error(`${f.name} is larger than ${MAX_UPLOAD / 1_048_576} MB, too big to upload.`)
  return f
}

/**
 * Copies the file's bytes (from the file store or the blob store, never from a path the Bot names) to a fresh private temp file and returns its path for the page's file input.
 * The temp file stays for an hour so the page can still read it after the call (a form submit), then goes with the next upload.
 */
export function stage(c: ToolCtx, f: BotFile): string {
  taint(c, f.source) // a file that came from the web stays untrusted when it goes back into a page
  const bytes = f.blobId ? readBlob(c.ctx.cfg.dataRoot, f.blobId) : Buffer.from(f.text, 'utf8')
  if (!bytes) throw new Error(`${f.name} could not be read.`)
  if (bytes.length > MAX_UPLOAD) throw new Error(`${f.name} is larger than ${MAX_UPLOAD / 1_048_576} MB, too big to upload.`)
  const root = join(c.ctx.cfg.dataRoot, 'boathouse-browser', 'uploads', c.t.agent.id)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const d of readdirSync(root)) { try { if (Date.now() - statSync(join(root, d)).mtimeMs > KEEP_MS) rmSync(join(root, d), { recursive: true, force: true }) } catch { /* gone */ } }
  const dir = join(root, randomBytes(8).toString('hex'))
  mkdirSync(dir, { mode: 0o700 })
  const file = join(dir, f.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file')
  writeFileSync(file, bytes, { mode: 0o600 })
  return file
}

/** Deletes staged upload copies: one Bot's (its turn ended, it was stopped or deleted) or everyone's (server start). The page may still need a path it was given only until then. */
export function sweepUploads(dataRoot: string, agentId?: string): void {
  try { rmSync(join(dataRoot, 'boathouse-browser', 'uploads', ...(agentId ? [agentId] : [])), { recursive: true, force: true }) } catch { /* nothing staged */ }
}
