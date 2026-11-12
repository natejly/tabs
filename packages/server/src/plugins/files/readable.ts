import type { ToolCtx } from '../../tools/types.js'
import { attachments } from './attach.js'
import { files, taint } from './tools.js'

/**
 * A sandboxed script can open this Bot's whole files folder (owner attachments, files a plugin wrote from untrusted content) and print
 * it back to the model, auto-approved. It reads through paths we cannot see, so we don't try: before the run, taint the turn with every
 * source that is readable there (source-tagged attachments that have a copy to materialise, and source-tagged file rows). No source-tagged
 * content means the turn stays clean, so the owner's own files and photos cost nothing.
 */
// ponytail: an attachment row deleted while its on-disk copy stayed has lost its source and is not covered; unmaterialize on delete would close it.
export function taintReadable(c: ToolCtx): void {
  const id = c.t.agent.id
  for (const a of attachments(c.ctx).list()) if (a.agentId === id && a.source && (a.blobId || a.text)) taint(c, a.source)
  for (const f of files(c.ctx).list(id)) taint(c, f.source)
}
