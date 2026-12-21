import { randomUUID } from 'node:crypto'
import type { CodeGroup } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { liveRec } from './runner.js'
import { sessions, type Rec } from './store.js'

const groups = (ctx: Ctx) => ctx.store<CodeGroup>('claude_code_groups')
export const listGroups = (ctx: Ctx): CodeGroup[] => groups(ctx).list().sort((a, b) => a.createdAt - b.createdAt)

export function createGroup(ctx: Ctx, name: string, color: string): CodeGroup {
  return groups(ctx).put({ id: `grp-${randomUUID().slice(0, 8)}`, name, color, createdAt: Date.now() })
}
export function updateGroup(ctx: Ctx, id: string, p: { name?: string; color?: string; pinned?: boolean }): CodeGroup {
  const g = groups(ctx).get(id)
  if (!g) throw new HttpError(404, 'No such group')
  const { pinnedAt: _p, ...rest } = g
  return groups(ctx).put({ ...rest, ...(p.name ? { name: p.name } : {}), ...(p.color ? { color: p.color } : {}), ...((p.pinned ?? !!g.pinnedAt) ? { pinnedAt: g.pinnedAt ?? Date.now() } : {}) })
}
/** Removes the group; its sessions stay, ungrouped. */
export function deleteGroup(ctx: Ctx, id: string): void {
  for (const s of sessions(ctx).list()) if (s.groupId === id) setGroup(ctx, s.id, null)
  groups(ctx).del(id)
}
/** Mutates the live record when there is one, so the runner's next save keeps it (as flags.ts does). */
export function setGroup(ctx: Ctx, id: string, groupId: string | null): Rec {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  if (groupId && !groups(ctx).get(groupId)) throw new HttpError(404, 'No such group')
  if (groupId) s.groupId = groupId; else delete s.groupId
  sessions(ctx).put(s)
  return s
}
/** The owner's drag order of the pinned sessions: `ids` first to last. Unknown or unpinned ids are skipped. */
export function reorderPins(ctx: Ctx, ids: readonly string[]): void {
  let n = 0
  for (const id of ids) {
    const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
    if (!s?.pinnedAt) continue
    s.pinOrder = n++
    sessions(ctx).put(s)
  }
}

/** The owner's drag order of the unpinned sessions ("Custom order" sort): `ids` first to last. Pinned, settled and unknown ids are skipped. */
export function reorderManual(ctx: Ctx, ids: readonly string[]): void {
  let n = 0
  for (const id of ids) {
    const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
    if (!s || s.pinnedAt || s.settledAt) continue
    s.manualOrder = n++
    sessions(ctx).put(s)
  }
}
