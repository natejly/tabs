import type { Ctx } from '../../ctx.js'
import { applyEdits, MAX_WIDGETS, parseContent, type Edits, type HomeWidget } from './model.js'

export const widgetsOf = (ctx: Ctx) => ctx.store<HomeWidget>('homewidgets')
/** Newest first, like the phone's list. */
export const listWidgets = (ctx: Ctx): HomeWidget[] => widgetsOf(ctx).list().sort((a, b) => b.updatedAt - a.updatedAt)

/** Creates the widget (no id) or replaces that widget's content. `updatedAt` is the version, so it always moves forward. */
export function setWidget(ctx: Ctx, agentId: string, sessionId: string | undefined, input: { id?: string; content: unknown }): { w: HomeWidget; created: boolean } {
  const content = parseContent(input.content)
  const old = input.id ? widgetsOf(ctx).get(input.id) : undefined
  if (input.id && !old) throw new Error('No such widget. Leave id out to create one.')
  if (old && old.agentId !== agentId) throw new Error('That widget belongs to another Bot.')
  if (!old && widgetsOf(ctx).list().length >= MAX_WIDGETS) throw new Error(`There are already ${MAX_WIDGETS} widgets, the limit. Delete one first.`)
  const now = Date.now()
  const w: HomeWidget = { id: old?.id ?? `hw_${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`, ...content, agentId, ...(sessionId ? { sessionId } : {}), createdAt: old?.createdAt ?? now, updatedAt: Math.max(now, (old?.updatedAt ?? 0) + 1) }
  widgetsOf(ctx).put(w)
  return { w, created: !old }
}

export function editWidget(ctx: Ctx, id: string, edits: Edits): { applied: number; updatedAt?: number } {
  const w = widgetsOf(ctx).get(id)
  if (!w) return { applied: 0 }
  const { elements, applied } = applyEdits(w.elements, edits)
  if (!applied) return { applied }
  const updatedAt = Math.max(Date.now(), w.updatedAt + 1)
  widgetsOf(ctx).put({ ...w, elements, updatedAt })
  return { applied, updatedAt }
}
