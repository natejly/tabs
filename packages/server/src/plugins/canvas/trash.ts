import type { Canvas, TrashItem } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { TRASH_DAYS } from '../files/disk.js'
import { clearRefresh, linkOf } from './live.js'

/**
 * A trashed canvas: its row moves here; its versions, state and refresh link stay keyed by the canvas id, so a restore is one put.
 * The refresh routine is paused while it waits (`paused` = we paused it, so a restore resumes only that).
 */
export interface TrashedCanvas { id: string; agentId: string; canvas: Canvas; deletedAt: number; paused?: string }
export const TRASH = 'canvas_trash'
const DAY = 86_400_000
const trash = (ctx: Ctx) => ctx.store<TrashedCanvas>(TRASH)
const rows = (ctx: Ctx) => ctx.store<Canvas>('canvases')

/** Move a canvas to the Trash (restorable for TRASH_DAYS). False = no such canvas. */
export function trashCanvas(ctx: Ctx, id: string): boolean {
  const cv = rows(ctx).get(id)
  if (!cv) return false
  const l = linkOf(ctx, id)
  const r = l && ctx.scheduler.get(l.routineId)
  const pause = r && !r.paused ? r.id : undefined
  ctx.db.transaction(() => {
    trash(ctx).put({ id, agentId: cv.agentId, canvas: cv, deletedAt: Date.now(), ...(pause ? { paused: pause } : {}) })
    rows(ctx).del(id)
  })()
  if (pause) ctx.scheduler.update(pause, { paused: true }) // a refresh of a trashed canvas would only fail
  ctx.hub.publish('canvas', { type: 'deleted', id })
  return true
}

/** Put a trashed canvas back as it was: same id, version, title, body, pin and state. */
export function restoreCanvas(ctx: Ctx, id: string): Canvas | undefined {
  const t = trash(ctx).get(id)
  if (!t) return undefined
  if (rows(ctx).get(id)) throw new Error('That canvas is already back')
  ctx.db.transaction(() => {
    rows(ctx).put(t.canvas)
    trash(ctx).del(id)
  })()
  if (t.paused && ctx.scheduler.get(t.paused)) ctx.scheduler.update(t.paused, { paused: false })
  ctx.hub.publish('canvas', { type: 'updated', id, version: t.canvas.version })
  return t.canvas
}

/** Delete a trashed canvas for good: its versions, state and refresh routine go too. */
export function purgeTrashedCanvas(ctx: Ctx, id: string): boolean {
  if (!trash(ctx).del(id)) return false
  ctx.store('canvas_versions').delByAgent(id) // a version row's agentId is its canvas id
  ctx.store('canvas_state').del(id)
  clearRefresh(ctx, id)
  return true
}

export const trashedCanvases = (ctx: Ctx, agentId?: string): TrashedCanvas[] => trash(ctx).list(agentId)

export function canvasTrashItems(ctx: Ctx, agentId: string): TrashItem[] {
  return trash(ctx).list(agentId).map(({ id, canvas: c, deletedAt }) => ({
    tid: id, id, path: c.title, name: c.title, kind: 'canvas' as const, size: Buffer.byteLength(c.html), deletedAt, expiresAt: deletedAt + TRASH_DAYS * DAY, pluginId: 'canvas',
  }))
}

/** Purge canvases trashed more than TRASH_DAYS ago; returns how many went. */
export function sweepCanvasTrash(ctx: Ctx, now = Date.now()): number {
  let n = 0
  for (const t of trash(ctx).list()) if (now >= t.deletedAt + TRASH_DAYS * DAY && purgeTrashedCanvas(ctx, t.id)) n++
  return n
}
