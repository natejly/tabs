import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { config } from './store.js'
import { git } from './git.js'
import { isRepo } from './repos.js'
import { remoteGit } from './remotefiles.js'
import { isServerMachine } from './machines.js'
import { normalizeRemote } from './remote.js'
import { readRootProjectFile } from './rootfile.js'

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' }
const FAVICONS = ['favicon.svg', 'favicon.ico', 'favicon.png', 'public/favicon.svg', 'public/favicon.ico', 'public/favicon.png', 'static/favicon.ico', 'src/favicon.ico', 'app/favicon.ico', 'app/icon.png', 'assets/icon.png', 'icon.png']
const MAX_BYTES = 512 * 1024

/** The image file for a project: its chosen `iconImage` (a path inside the folder), else the first favicon found. Never outside the folder, never a link out of it, never a big file. */
export async function repoIcon(ctx: Ctx, repoId: string): Promise<{ file: string; type: string } | undefined> {
  const r = config(ctx).repos.find((x) => x.id === repoId)
  if (!r || r.machineId || !fs.existsSync(r.path)) return undefined
  const root = fs.realpathSync(r.path)
  for (const rel of [...(r.iconImage ? [r.iconImage] : []), ...[readRootProjectFile(root).iconPath ?? []].flat(), ...FAVICONS]) {
    try {
      const f = fs.realpathSync(path.resolve(root, rel))
      const type = TYPES[path.extname(f).toLowerCase()]
      if (type && f.startsWith(root + path.sep) && fs.statSync(f).isFile() && fs.statSync(f).size <= MAX_BYTES) return { file: f, type }
    } catch { /* not there: try the next */ }
  }
  return undefined
}

/** Repo id -> the repository its folder is a checkout of (the origin remote, read on its own computer), for the Sessions list's "Group by repository". Plain folders and unreachable computers have none. */
export async function repoIdentities(ctx: Ctx): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  await Promise.all(config(ctx).repos.map(async (r) => {
    out[r.id] = null
    if (r.vcs === 'none') return
    const here = !r.machineId || isServerMachine(ctx, r.machineId)
    if (here && !isRepo(r.path)) return
    const args = ['remote', 'get-url', 'origin']
    const u = String(await (here ? git(r.path, args, { timeout: 5000 }) : remoteGit(ctx, r.machineId!, r.path)(args)).catch(() => '')).trim()
    if (u) out[r.id] = normalizeRemote(u)
  }))
  return out
}
