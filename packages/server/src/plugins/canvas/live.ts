import type { Canvas } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { dataTitle } from '../versioned.js'

/** A canvas kept current by a routine. id = canvasId, so a canvas has at most one link; agentId lets the Coll list per Bot. */
export interface CanvasLink { id: string; agentId: string; routineId: string }
export const LINKS = 'canvas_links'
const links = (ctx: Ctx) => ctx.store<CanvasLink>(LINKS)
const canvasesOf = (ctx: Ctx) => ctx.store<Canvas>('canvases')
const changed = (ctx: Ctx, id: string) => ctx.hub.publish('canvas', { type: 'meta', id })

/** The routine's task: it names the canvas by id only (a title is data and could carry instructions). */
export const refreshPrompt = (canvasId: string): string =>
  `Refresh the canvas ${canvasId}. Call canvas_read {id: "${canvasId}"} for its current source, then update whatever is out of date (figures, lists, dates, text) with current information from your tools, and apply it with small canvas_edit str_replace ops that keep the layout. Never create a new canvas. If nothing changed, make no edit. Stay silent unless the refresh failed.`

/** The routine behind a canvas, if the link and the routine both still exist (a stale link is dropped on the way). */
export function linkOf(ctx: Ctx, canvasId: string): CanvasLink | undefined {
  const l = links(ctx).get(canvasId)
  if (!l) return undefined
  if (ctx.scheduler.get(l.routineId)) return l
  links(ctx).del(canvasId)
  return undefined
}

/** The canvas as the API shows it: its stored fields plus `refresh` when linked. */
export const decorate = <T extends Canvas | Omit<Canvas, 'html'>>(ctx: Ctx, cv: T): T => {
  const l = linkOf(ctx, cv.id)
  return l ? { ...cv, refresh: { routineId: l.routineId } } : cv
}

/** "Keep this updated": link the canvas to a cron routine that asks its Bot to refresh it. Calling again re-schedules the same routine. */
export function setRefresh(ctx: Ctx, canvasId: string, cron: string, timezone?: string): CanvasLink {
  const cv = canvasesOf(ctx).get(canvasId)
  if (!cv) throw new HttpError(404, 'No such canvas')
  const old = linkOf(ctx, canvasId)
  if (old) {
    ctx.scheduler.update(old.routineId, { trigger: { kind: 'cron', cron }, ...(timezone ? { timezone } : {}), paused: false })
    changed(ctx, canvasId)
    return old
  }
  const r = ctx.scheduler.create(cv.agentId, { name: `Refresh ${dataTitle(cv.title, 60)}`, prompt: refreshPrompt(canvasId), trigger: { kind: 'cron', cron }, ...(timezone ? { timezone } : {}), silent: true })
  const l = links(ctx).put({ id: canvasId, agentId: cv.agentId, routineId: r.id })
  changed(ctx, canvasId)
  return l
}

/** Stop keeping it updated: the link and its routine go. */
export function clearRefresh(ctx: Ctx, canvasId: string): void {
  const l = links(ctx).get(canvasId)
  if (!l) return
  links(ctx).del(canvasId)
  if (ctx.scheduler.get(l.routineId)) ctx.scheduler.remove(l.routineId)
  changed(ctx, canvasId)
}

/** A canvas (one in the Trash too) is kept updated by this routine. */
export const refreshes = (ctx: Ctx, routineId: string): boolean => links(ctx).list().some((l) => l.routineId === routineId)

/** The routine was deleted elsewhere (Routines page, Bot delete): its link goes. */
export function routineRemoved(ctx: Ctx, routineId: string): void {
  for (const l of links(ctx).list()) if (l.routineId === routineId) { links(ctx).del(l.id); changed(ctx, l.id) }
}

/** Pin flag on the canvas row: no new version, no frame reload. */
export function setPinned(ctx: Ctx, canvasId: string, pinned: boolean): Canvas {
  const cv = canvasesOf(ctx).get(canvasId)
  if (!cv) throw new HttpError(404, 'No such canvas')
  const { pinned: _p, ...rest } = cv
  const next = canvasesOf(ctx).put(pinned ? { ...rest, pinned: true } : rest)
  changed(ctx, canvasId)
  return next
}

/** Hand a canvas to another Bot: its tools and Library are per Bot, so ownership moves. The refresh routine belongs to the old Bot, so it goes (set it again under the new one); versions and state key off the canvas id and stay. */
export function transferCanvas(ctx: Ctx, canvasId: string, agentId: string): Omit<Canvas, 'html'> {
  const cv = canvasesOf(ctx).get(canvasId)
  if (!cv) throw new HttpError(404, 'No such canvas')
  if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot')
  if (cv.agentId === agentId) { const { html: _h, ...m } = cv; return m }
  clearRefresh(ctx, canvasId)
  const { html: _h, ...meta } = canvasesOf(ctx).put({ ...cv, agentId })
  changed(ctx, canvasId)
  return meta
}
