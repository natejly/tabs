import type { Ctx } from '../../ctx.js'
import { listCodeMachines } from './machines.js'
import { config } from './store.js'

const hit = (words: readonly string[], text: string): boolean => words.every((w) => text.toLowerCase().includes(w))

/** The `@` list's Projects group: the owner's approved folders on this computer (a pick inserts the path, even outside the worktree). */
export function projectRows(ctx: Ctx, q: string): { id: string; label: string; path: string }[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return config(ctx).repos.filter((r) => !r.machineId?.startsWith('peer:') && hit(words, `${r.label} ${r.path}`)).slice(0, 6).map((r) => ({ id: r.id, label: r.label.slice(0, 80), path: r.path }))
}

/** The `@` list's Machines group: the computers Tabs knows, online or not. */
export function machineRows(ctx: Ctx, q: string): { id: string; label: string }[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return listCodeMachines(ctx).machines.filter((m) => hit(words, m.label)).slice(0, 4).map((m) => ({ id: m.id, label: m.label.slice(0, 60) }))
}

/** Machine labels still valid for a send: ids come from the client, so each is looked up here. */
export const machineLabels = (ctx: Ctx, ids: readonly string[] = []): string[] => { const all = listCodeMachines(ctx).machines; return [...new Set(ids)].slice(0, 3).flatMap((id) => all.find((m) => m.id === id)?.label ?? []) }
