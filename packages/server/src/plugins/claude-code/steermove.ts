/** Calls a steer can move to the background instead of cutting: they keep running and their results come back later. */
const MOVABLE = new Set(['Bash', 'PowerShell', 'Task', 'Agent'])
export const movable = (name: string, input: Record<string, unknown>): boolean => MOVABLE.has(name) && input.run_in_background !== true

/** True when every one of them moved, so the owner's words can wait for the next step instead of aborting this one. False (nothing to move, refused, no answer in time) = steer as before. */
export async function moveAside(query: unknown, ids: Iterable<string>, ms = 3000): Promise<boolean> {
  const q = query as { backgroundTasks?: (toolUseId: string) => Promise<boolean> }
  const list = [...ids]
  if (!list.length || !q.backgroundTasks) return false
  let t: NodeJS.Timeout | undefined
  try {
    return await Promise.race([Promise.all(list.map((id) => q.backgroundTasks!(id))).then((r) => r.every((x) => x === true)), new Promise<boolean>((r) => { t = setTimeout(() => r(false), ms) })])
  } catch { return false } finally { clearTimeout(t) }
}
