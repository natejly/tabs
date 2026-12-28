import fs from 'node:fs'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import { ownerDirect } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { askFolder, folderState, forgetFolder, handOver, type FolderState } from '../../datafolder.js'
import { HttpError } from '../../util.js'
import { deps } from './index.js'

/** "Use this backup": opens a folder a backup was restored to as the data folder, and goes back to the one used before. The switch itself is core's (datafolder.ts); this keeps the list to pick from. */
export interface Restored { id: 'restored'; list: { root: string; /** When it was restored. */ at: number; /** When the backup was made. */ made?: number }[] }
const KEEP = 5
const store = (ctx: Ctx) => ctx.store<Restored>('backup_config')
const restored = (ctx: Ctx): Restored['list'] => (store(ctx).get('restored') as Restored | undefined)?.list ?? []
export const noteRestored = (ctx: Ctx, r: Restored['list'][number]): void => void store(ctx).put({ id: 'restored', list: [r, ...restored(ctx).filter((x) => x.root !== r.root)].slice(0, KEEP) })

/** `at` and `made` only for one a backup was restored to. `used`: it was the data folder before, so it holds what was done in it since. */
export interface OtherFolder { root: string; at?: number; made?: number; used?: boolean; /** On another drive than the home folder. */ away?: boolean }
export interface FolderView extends Omit<FolderState, 'earlier'> { others: OtherFolder[]; /** What opens the folder asked for: the app starts this server, or it runs on its own. */ restart: 'app' | 'server' }

const drive = (p: string): number | undefined => fs.statSync(p, { throwIfNoEntry: false })?.dev
const where = () => ({ home: deps.home })
function view(ctx: Ctx): FolderView {
  const { earlier, ...s } = folderState(ctx.cfg.dataRoot, where())
  const list = restored(ctx), kept = [ctx.cfg.dataRoot, ...earlier]
  const others: OtherFolder[] = [
    ...earlier.map((root) => ({ ...list.find((r) => r.root === root), root, used: true })),
    ...list.filter((r) => !kept.includes(r.root) && fs.existsSync(path.join(r.root, 'server.db'))),
  ]
  const home = drive(deps.home)
  return { ...s, others: others.map((o) => ({ ...o, ...(drive(o.root) !== home && { away: true }) })), restart: process.env.TABS_DESKTOP_HOST === '1' ? 'app' : 'server' }
}
/** Only for the owner at this computer: the folders are its own, and a phone or another computer must not be able to take the data from under it. */
export const folderView = (ctx: Ctx, c: Parameters<typeof ownerDirect>[0]): FolderView | undefined => (ownerDirect(c) ? view(ctx) : undefined)

export function folderRoutes(app: Hono, ctx: Ctx): void {
  const gate = (c: Parameters<typeof ownerDirect>[0]) => { if (!ownerDirect(c)) throw new HttpError(403, 'Which data folder Tabs uses can only be changed by the owner, on the computer Tabs runs on') }
  app.post('/api/apps/backup/use', async (c) => {
    gate(c)
    const { root } = z.object({ root: z.string().min(1).max(4000) }).parse(await c.req.json().catch(() => ({})))
    if (!view(ctx).others.some((o) => o.root === root)) throw new HttpError(400, 'Pick a backup you restored on this computer, or a folder Tabs used before')
    await askFolder(ctx.cfg.dataRoot, ctx.db, root, where(), { told: () => handOver(ctx), signal: c.req.raw.signal })
    publishFailed(ctx) // an earlier failure is over: its card goes
    ctx.audit.log('backup_use', undefined, { root })
    return c.json(view(ctx))
  })
  app.delete('/api/apps/backup/use', (c) => {
    gate(c)
    for (const what of ['next', 'failed'] as const) forgetFolder(what, where())
    publishFailed(ctx)
    ctx.audit.log('backup_use', undefined, { cancelled: true })
    return c.json(view(ctx))
  })
}

const ITEM = 'backup:folder', READ = 'folder-read'
/** The start opened another folder than the one it was meant to: a card in the main Bot's chat until the owner has read it. */
export function publishFailed(ctx: Ctx): void {
  const { failed } = folderState(ctx.cfg.dataRoot, where()), open = ctx.inbox.get(ITEM)
  if (!failed) { if (open) ctx.inbox.retract(ITEM); return }
  const main = ctx.agents.list().find((a) => a.isMain)
  if (!main || open?.revision === String(failed.at)) return
  ctx.inbox.publish({
    id: ITEM, pluginId: 'backup', agentId: main.id, kind: 'info', href: `chat/${main.id}`, revision: String(failed.at),
    title: 'Tabs opened your earlier data',
    summary: `It could not open ${failed.root}: ${failed.why} Your earlier data is unchanged. To try again, see Backups in Settings > Backup & storage.`,
    actionable: true, actions: [{ id: READ, label: 'Got it', style: 'primary' }],
  })
}
export function readFailed(action: { id: string }): void {
  if (action.id !== READ) throw new HttpError(400, 'Not an action of this item')
  forgetFolder('failed', where())
}
