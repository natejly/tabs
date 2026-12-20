import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

/** The script of a Claude Code workflow (T3's getWorkflowScript): the Workflow call's inline `script`, else the `.js` file Claude Code persisted for it (scriptPath in the call or its result). */
const CAP = 256 * 1024
const row = (ctx: Ctx, sid: string, kind: string, key: string, id: string): Record<string, any> | undefined => {
  const r = ctx.db.prepare(`SELECT data FROM claude_code_events WHERE session_id=? AND data LIKE ? AND data LIKE ? ORDER BY seq DESC LIMIT 1`).get(sid, `%"kind":"${kind}"%`, `%"${key}":${JSON.stringify(id)}%`) as { data: string } | undefined
  try { return r ? JSON.parse(r.data) : undefined } catch { return undefined }
}
/** Only a `.js` file under the session's folder or Claude Code's own config folder is read, symlinks resolved first, cut at 256 KB. */
export function readScriptFile(file: string, roots: string[]): { script: string; path: string; truncated: boolean } | null {
  try {
    if (!path.isAbsolute(file) || path.extname(file) !== '.js') return null
    const real = fs.realpathSync(file)
    const ok = roots.some((r) => { try { const rr = fs.realpathSync(r); return real === rr || real.startsWith(rr + path.sep) } catch { return false } })
    if (!ok || !fs.statSync(real).isFile()) return null
    const size = fs.statSync(real).size
    const fd = fs.openSync(real, 'r')
    try { const b = Buffer.alloc(Math.min(size, CAP)); fs.readSync(fd, b, 0, b.length, 0); return { script: b.toString('utf8'), path: real, truncated: size > CAP } } finally { fs.closeSync(fd) }
  } catch { return null }
}
export function workflowScript(ctx: Ctx, s: Rec, taskId: string): { script: string; path?: string; truncated: boolean } | null {
  const t = s.tasks?.find((x) => x.id === taskId && x.workflow !== undefined)
  if (!t?.toolUseId) return null
  const call = row(ctx, s.id, 'tool_use', 'id', t.toolUseId)
  const input = call?.input && typeof call.input === 'object' ? call.input as Record<string, unknown> : {}
  if (typeof input.script === 'string') return { script: input.script, truncated: false }
  const res = row(ctx, s.id, 'tool_result', 'toolUseId', t.toolUseId)
  const file = typeof input.scriptPath === 'string' ? input.scriptPath : /["']?scriptPath["']?\s*[:=]\s*["']?([^"'\n,}]+?\.js)/.exec(String(res?.tail ?? ''))?.[1]
  if (!file) return null
  const r = readScriptFile(file, [s.cwd, ...(s.launchCwd ? [s.launchCwd] : []), process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')])
  return r && { script: r.script, path: r.path, truncated: r.truncated }
}
