import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { openRegular } from '../../regularfile.js'
import { HttpError } from '../../util.js'
import { ensureHome, ownerSecret, resolveIn } from '../botcomputer/home.js'
import { execQuiet, sandboxAvailable } from '../botcomputer/procs.js'
import { shq } from '../claude-code/machines.js'
import { real } from '../claude-code/realpath.js'
import { under } from '../claude-code/secretpaths.js'
import type { Deps } from './poll.js'
import type { Watch } from './store.js'

/** Where a watched path is now, by the rules it was made under: a Bot's own watch stays in its home, the owner's stays off Tabs and sign-in data. Asked on every check, because the path can change after the watch is made. */
function placeOf(ctx: Ctx, w: Watch, p: string): string {
  if (w.createdBy === 'bot') return resolveIn(ensureHome(ctx, w.agentId, ctx.agents.get(w.agentId)?.name), p)
  const at = real(p)
  if (ownerSecret(ctx, at) || under(at, real(ctx.cfg.dataRoot))) throw new HttpError(403, 'That location holds Tabs or sign-in data and cannot be watched')
  return at
}

const CHUNK = 256 * 1024
/** New bytes of a watched log from `offset` (Number.MAX_SAFE_INTEGER: only its size). */
export function readWatchedLog(ctx: Ctx, w: Watch, file: string, offset: number): { size: number; text: string; end: number; reset: boolean } {
  const fd = openRegular(placeOf(ctx, w, file), fs.constants.O_RDONLY, { hardLinks: w.createdBy === 'owner' })
  try {
    const size = fs.fstatSync(fd).size
    if (offset === Number.MAX_SAFE_INTEGER) return { size, text: '', end: size, reset: false }
    const reset = offset > size, start = reset ? 0 : offset
    const buf = Buffer.alloc(Math.min(size - start, CHUNK))
    const n = buf.length ? fs.readSync(fd, buf, 0, buf.length, start) : 0
    return { size, text: buf.toString('utf8', 0, n), end: start + n, reset }
  } finally { fs.closeSync(fd) }
}

/** `d`, with a repository on this computer read where it belongs: a Bot's own from inside its sandbox (where there is one), so all git finds is in its home. */
export function inPlace(ctx: Ctx, w: Watch, d: Deps): Deps {
  const src = w.config.source
  if (w.kind !== 'git' || !src || !path.isAbsolute(src)) return d
  return { ...d, git: async (args) => {
    const at = placeOf(ctx, w, src)
    if (w.createdBy === 'owner') return d.git(args)
    if (at !== src) throw new Error('That folder has moved')
    if (!sandboxAvailable()) return d.git(args)
    const r = await execQuiet(ctx, { agentId: w.agentId, command: `${['git', ...args].map(shq).join(' ')} 2>/dev/null`, cwd: ensureHome(ctx, w.agentId), maxBytes: 1024 * 1024 })
    if (r.exitCode !== 0) throw new Error('git could not read that folder')
    return r.output
  } }
}
