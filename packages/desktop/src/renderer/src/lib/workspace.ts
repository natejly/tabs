import type { WorkspaceInfo } from '@boathouse/protocol'

// Which server this window talks to, so per-chat state saved in localStorage never crosses between the home server and the local workspace
// (a chat id can exist in both when home started as a copy of the local data).
// The local workspace keeps the plain keys: everything stored before remote mode existed, or without an origin, was local and stays visible there.

let info: WorkspaceInfo | null = null
let prefix = ''
const subs = new Set<() => void>()
/** Called when the server (and so the storage prefix) is known and differs from what was assumed before the connection: stores that loaded early reload. */
export const onWorkspaceChange = (cb: () => void): (() => void) => (subs.add(cb), () => { subs.delete(cb) })

/** Set once per run from the connection (api.getConnection), before anything cached is read. */
export function setWorkspace(w: WorkspaceInfo | undefined, serverUrl: string): void {
  info = w ?? null
  let origin = serverUrl
  try { origin = new URL(serverUrl).origin } catch { /* keep as given */ }
  const next = w?.mode === 'remote' ? `${origin}|` : ''
  const changed = next !== prefix
  prefix = next
  if (changed) subs.forEach((f) => f())
}

export const getWorkspace = (): WorkspaceInfo | null => info

/** A storage or cache key for the current server. */
export const scoped = (key: string): string => prefix + key

/** Test hook. */
export const resetWorkspace = (): void => { info = null; prefix = '' }
/** Test hook. */
export const currentPrefix = (): string => prefix
