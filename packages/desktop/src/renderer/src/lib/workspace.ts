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
export const scoped = (key: string): string => winPrefix + prefix + key

/** Like `scoped`, but shared by every window of this app: unsent drafts follow a chat into its pop-out window. */
export const serverScoped = (key: string): string => prefix + key

/** Whether a `serverScoped` key belongs to the current server. The local one has no prefix, so there it is any key without an origin's. */
export const onThisServer = (k: string): boolean => prefix ? k.startsWith(prefix) : !/^[a-z][a-z0-9+.-]*:\/\/[^|]*\|/i.test(k)

// A pop-out window of a chat, session or tab runs the whole app but keeps its own saved state (open tabs, layout, selection) under this prefix, so it never overwrites the main window's.
let winPrefix = ''
let winAgent: string | null = null
/** Called once, before anything reads storage (lib/popScope.ts). `agent`: the Bot this window shows. */
export function setWindowScope(p: string, agent: string | null): void { winPrefix = p; winAgent = agent }
export const windowAgent = (): string | null => winAgent

/** Test hook. */
export const resetWorkspace = (): void => { info = null; prefix = '' }
/** Test hook. */
export const currentPrefix = (): string => prefix
