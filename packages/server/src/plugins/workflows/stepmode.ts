import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Runtime modes of workflow and mission agent steps (C9). Pure rules, shared by both plugins; the plugins own where a step's mode comes from.

/** The file-edit tools Auto-accept edits may waive: whole-file and partial writes on a Mac. Nothing else is ever waived by a mode. */
export const EDIT_TOOLS = new Set(['host_write_file', 'host_edit_file'])

const expand = (p: string): string => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p)

/** The real path of `p`: symlinks resolved on the longest part that exists (a dangling link is followed to where it points), the rest appended as written (a file about to be created). */
function real(p: string, depth = 0): string {
  if (depth > 20) return '/\0loop' // a link loop is never inside anything
  let head = path.resolve(p), tail = ''
  for (;;) {
    try { return path.join(fs.realpathSync(head), tail) } catch {
      try { if (fs.lstatSync(head).isSymbolicLink()) return real(path.join(path.resolve(path.dirname(head), fs.readlinkSync(head)), tail), depth + 1) } catch { /* not a link: climb */ }
      const up = path.dirname(head)
      if (up === head) return path.join(head, tail)
      tail = path.join(path.basename(head), tail); head = up
    }
  }
}

/** Is `file` inside `workspace` once `..` and symlinks are resolved? A relative path, a sibling that shares a prefix (`/ws-evil`) and the workspace itself are all outside. */
export function insideWorkspace(file: unknown, workspace: unknown): boolean {
  if (typeof file !== 'string' || typeof workspace !== 'string' || !file || !workspace) return false
  const f = expand(file), w = expand(workspace)
  if (!path.isAbsolute(f) || !path.isAbsolute(w) || f.includes('\0')) return false
  const rf = real(f), rw = real(w)
  return rf.startsWith(rw.endsWith(path.sep) ? rw : rw + path.sep)
}

/** Auto-accept edits: a write or edit of a file on this computer inside the step's own workspace. */
export function waivesEdit(tool: string, input: Record<string, unknown>, workspace: string | undefined, onThisComputer: boolean): boolean {
  return onThisComputer && !!workspace && EDIT_TOOLS.has(tool) && insideWorkspace(input.path, workspace)
}

/** Which of two modes lets a step do more: a stored grant of `full_access` covers a request for `auto_accept_edits`. */
export type Elevated = 'auto_accept_edits' | 'full_access'
export const covers = (grant: Elevated | undefined, want: Elevated): boolean => !!grant && (grant === 'full_access' || grant === want)
