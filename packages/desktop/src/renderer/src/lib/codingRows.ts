import type { Agent } from '@boathouse/protocol'

// plugins/<id>/inUse.ts may export `useCodingRows(owner, crew)`: should the New tab and `/c` show coding rows? No edit here to add one; core names no plugin.
type Hook = (owner: Pick<Agent, 'kind'> | undefined, crew: unknown) => boolean
const hooks = Object.values(import.meta.glob<{ useCodingRows?: Hook }>('../plugins/*/inUse.ts', { eager: true })).flatMap((m) => (m.useCodingRows ? [m.useCodingRows] : []))

/** The hook list is fixed at build time, so the number of hook calls per render never changes. */
export function useCodingRows(owner: Pick<Agent, 'kind'> | undefined, crew: unknown): boolean {
  let on = false
  for (const h of hooks) on = h(owner, crew) || on
  return on
}
