import fs from 'node:fs'
import path from 'node:path'
import { kvGet, kvSet } from '../../db.js'
import type { ToolCtx } from '../../tools/types.js'
import { attachments } from './attach.js'
import { UNKNOWN_SOURCE } from './disk.js'
import { filesDir, rmHeld } from './paths.js'
import { files, taint } from './tools.js'

/**
 * A sandboxed script can open this Bot's whole files folder (owner attachments, files a plugin wrote from untrusted content) and print
 * it back to the model, auto-approved. It reads through paths we cannot see, so we don't try: before the run, taint the turn with every
 * source that is readable there (source-tagged attachments that have a copy to materialise, source-tagged file rows, and any
 * `.attachments/<id>` copy that has no row, whose source is lost: tainted as unknown and removed). No source-tagged content means the turn
 * stays clean, so the owner's own files and photos cost nothing.
 */
export function taintReadable(c: ToolCtx): void {
  const id = c.t.agent.id, rows = attachments(c.ctx)
  for (const a of rows.list()) if (a.agentId === id && a.source && (a.blobId || a.text)) taint(c, a.source)
  for (const f of files(c.ctx).list(id)) taint(c, f.source)
  const root = filesDir(c.ctx.cfg.dataRoot, { id, shared: false }), dir = path.join(root, '.attachments')
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { /* no attachments folder */ }
  for (const n of names) {
    if (rows.get(n)?.agentId === id) continue
    taint(c, UNKNOWN_SOURCE)
    try { rmHeld(root, path.join(dir, n)) } catch { /* .attachments is a link, or being changed: what it leads to is not ours to remove, and the turn is tainted already */ }
  }
}

/**
 * A job folder keeps bytes the owner never sees (dot files, `.in/`) and a later run of the same job can print them back. So the job
 * remembers, host-side where the sandbox cannot write, the sources of every turn that ran it, and a later turn that runs it takes them on.
 */
const jobKey = (c: ToolCtx, parent: string, job: string) => `sandbox.job.${c.t.agent.id}.${parent}.${job}`
export function taintJob(c: ToolCtx, parent: string, job: string): void {
  try { for (const s of JSON.parse(kvGet(c.ctx.db, jobKey(c, parent, job)) ?? '[]') as string[]) taint(c, s) } catch { /* unreadable record: nothing to add */ }
}
// ponytail: one kv row per tainted job, never pruned (a deleted Bot's rows stay); small, and a prune hook can drop `sandbox.job.<bot>.` later.
export function noteJob(c: ToolCtx, parent: string, job: string): void {
  if (!c.turn.sources.size) return
  const k = jobKey(c, parent, job)
  try { kvSet(c.ctx.db, k, JSON.stringify([...new Set([...(JSON.parse(kvGet(c.ctx.db, k) ?? '[]') as string[]), ...c.turn.sources])])) } catch { /* best effort */ }
}
