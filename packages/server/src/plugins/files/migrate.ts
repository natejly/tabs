import { log } from '../../log.js';
import fs from 'node:fs'
import path from 'node:path'
import type { BotFile, BotFileVersion } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { cleanName } from '../../uploads/detect.js'
import { diskFiles, KEEP_VERSIONS } from './disk.js'
import { baseName, cleanRel, foldKey, type OwnerRef } from './paths.js'

/**
 * Bots' files used to live in two SQLite tables (`files`, `file_versions`); they now live in folders (disk.ts). This moves them over:
 * - idempotent: a row already on disk is skipped (or repaired when the disk copy is the same version but differs), and one that
 *   was edited on disk since (a higher version) is never touched;
 * - crash-safe: every row is written atomically, `files-migration.json` records the phase, and a rerun continues;
 * - nothing is lost: ids, versions (the last KEEP_VERSIONS become .history snapshots), author, taint source, autoSaved, delivered
 *   and blob references all carry over;
 * - an old row stays until a verification pass has compared it with the disk copy; then it gets `migratedAt` and is
 *   ignored from then on. They are deleted one release later, not now.
 */
type Legacy = BotFile & { migratedAt?: number }
export interface Journal { phase: 'importing' | 'verifying' | 'done'; startedAt: number; imported: number; failed: string[]; verifiedAt?: number }
const journalFile = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'files-migration.json')
export const readJournal = (ctx: Ctx): Journal | undefined => { try { return JSON.parse(fs.readFileSync(journalFile(ctx), 'utf8')) as Journal } catch { return undefined } }
const writeJournal = (ctx: Ctx, j: Journal): void => {
  const f = journalFile(ctx), tmp = `${f}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(j))
  fs.renameSync(tmp, f)
}

/** The old flat name made into a safe path: no leading dots, nothing the folder layer refuses. */
function legacyPath(name: string): string {
  const n = cleanName(name).replace(/^\.+/, '_')
  try { return cleanRel(n) } catch { return 'file' }
}
const inferAuthor = (r: Legacy, vs: BotFileVersion[]): 'bot' | 'owner' => r.author ?? (r.delivered ? 'bot' : r.blobId ? 'owner' : vs[0]?.author === 'agent' ? 'bot' : 'owner')

function importRow(ctx: Ctx, r: Legacy, vs: BotFileVersion[]): void {
  const store = diskFiles(ctx)
  const have = store.get(r.id)
  if (have && have.version > r.version) return // edited on disk since: the disk copy is newer
  const ref: OwnerRef = { id: r.agentId, shared: !!r.ownerKind } // 'crew', or 'section' from before crews
  let rel = have?.path ?? legacyPath(r.name)
  for (let i = 2; !have; i++) {
    const clash = store.byPath(ref, rel)
    if (!clash || clash.id === r.id) break
    rel = legacyPath(r.name).replace(/(\.[^./]+)?$/, ` (${i})$1`)
  }
  const { migratedAt: _m, ...row } = r
  store.put({ ...row, name: baseName(rel), path: rel, author: inferAuthor(r, vs) })
  if (!r.blobId && r.kind !== 'other') for (const v of vs.slice(-KEEP_VERSIONS)) store.versions.put({ ...v, fileId: r.id })
}

function verifyRow(ctx: Ctx, r: Legacy, vs: BotFileVersion[]): boolean {
  const store = diskFiles(ctx), cur = store.get(r.id)
  if (!cur) return false
  if (cur.version > r.version) return true
  if (cur.version !== r.version || cur.kind !== r.kind || cur.text !== r.text || cur.blobId !== r.blobId || cur.createdAt !== r.createdAt) return false
  if (foldKey(cur.path ?? cur.name).length === 0) return false
  if (!r.blobId && r.kind !== 'other') for (const v of vs.slice(-KEEP_VERSIONS)) if (store.versions.get(`${r.id}:${v.version}`)?.text !== v.text) return false
  return true
}

/** Boot: move every not-yet-migrated row. Returns what happened (the journal), or undefined when there was nothing to do. */
export function migrateToDisk(ctx: Ctx): Journal | undefined {
  const rows = ctx.store<Legacy>('files'), vers = ctx.store<BotFileVersion>('file_versions')
  const pending = rows.list().filter((r) => !r.migratedAt)
  if (!pending.length) return undefined
  const j: Journal = { phase: 'importing', startedAt: readJournal(ctx)?.startedAt ?? Date.now(), imported: 0, failed: [] }
  writeJournal(ctx, j)
  const versionsOf = new Map(pending.map((r) => [r.id, vers.list(r.id)]))
  for (const r of pending) {
    try { importRow(ctx, r, versionsOf.get(r.id)!); j.imported++ } catch (e) {
      j.failed.push(r.id)
      log.error('files', `[files] could not move "${r.name}" (${r.id}) to disk, the old copy is kept: ${(e as Error).message}`)
    }
  }
  j.phase = 'verifying'
  writeJournal(ctx, j)
  const bad = new Set(j.failed)
  for (const r of pending) if (!bad.has(r.id) && !verifyRow(ctx, r, versionsOf.get(r.id)!)) bad.add(r.id)
  j.failed = [...bad]
  const now = Date.now()
  for (const r of pending) if (!bad.has(r.id)) rows.put({ ...r, migratedAt: now }) // verified: keep the old row one release, but out of use
  if (!bad.size) { j.phase = 'done'; j.verifiedAt = now } else log.error('files', `[files] ${bad.size} file(s) did not verify after moving to disk; their old rows are kept and it will be retried at the next start`)
  writeJournal(ctx, j)
  return j
}
