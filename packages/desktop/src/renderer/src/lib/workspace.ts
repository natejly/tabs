import type { WorkspaceInfo } from '@boathouse/protocol'

// Which server this window talks to, so per-chat state saved in localStorage never crosses between the home server and the local workspace
// (a chat id can exist in both when home started as a copy of the local data).
// The local workspace keeps the plain keys: everything stored before remote mode existed, or without an origin, was local and stays visible there.

let info: WorkspaceInfo | null = null
let prefix = ''

/** Set once per run from the connection (api.getConnection), before anything cached is read. */
export function setWorkspace(w: WorkspaceInfo | undefined, serverUrl: string): void {
  info = w ?? null
  let origin = serverUrl
  try { origin = new URL(serverUrl).origin } catch { /* keep as given */ }
  prefix = w?.mode === 'remote' ? `${origin}|` : ''
}

export const getWorkspace = (): WorkspaceInfo | null => info

/** A storage or cache key for the current server. */
export const scoped = (key: string): string => prefix + key

/** Test hook. */
export const resetWorkspace = (): void => { info = null; prefix = '' }
