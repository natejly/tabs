import { stageGet, stageSubscribe } from '../../../lib/stage'
import { viewApi } from './viewApi'

/**
 * The bottom terminal dock of a coding tab (⌘J). One owner shell per session, started through the server's owner-only shells route: the client never names a folder,
 * the server resolves the session's cwd (the worktree for a worktree session) from its own record. The shell outlives hiding the dock and the tab being out of sight;
 * it is killed when the session's tab is closed (reaped below) or the session is deleted (the server sweeps it).
 */
const H_KEY = 'boathouse.codeDockH'
export const DOCK_MIN = 120
export const DOCK_DEFAULT = 260
const KEEP_ABOVE = 160 // the transcript keeps at least this much

/** Height inside [DOCK_MIN, avail - KEEP_ABOVE]; avail is the tab's height. */
export const clampDock = (h: number, avail: number): number => Math.round(Math.min(Math.max(h, DOCK_MIN), Math.max(DOCK_MIN, avail - KEEP_ABOVE)))
export const readDockH = (): number => { try { const n = Number(localStorage.getItem(H_KEY)); return Number.isFinite(n) && n > 0 ? n : DOCK_DEFAULT } catch { return DOCK_DEFAULT } }
export const writeDockH = (h: number): void => { try { localStorage.setItem(H_KEY, String(Math.round(h))) } catch { /* private window */ } }

const shells = new Map<string, Set<string>>() // session id -> the shells its dock started
const opened = new Set<string>() // sessions whose dock is showing (survives the tab remounting)
export const dockWasOpen = (sid: string): boolean => opened.has(sid)
export const setDockOpen = (sid: string, on: boolean): void => { if (on) opened.add(sid); else opened.delete(sid) }

/** Sessions whose dock shell should be killed: those no longer behind any open coding tab. */
export const orphans = (tracked: Iterable<string>, items: { kind: string; ref: string }[]): string[] => [...tracked].filter((sid) => !items.some((i) => i.kind === 'code' && i.ref === sid))

/** The session's dock shell: the one already started if it still runs, else a new one in the session's folder. */
export async function ensureShell(sid: string): Promise<string> {
  const known = shells.get(sid)
  const list = await viewApi.shells(sid)
  const live = list.find((x) => known?.has(x.id) && x.live)
  if (live) return live.id
  const sh = await viewApi.startShell(sid)
  trackShell(sid, sh.id)
  return sh.id
}
/** A shell started from the dock dies with the session's tab, like the first one. */
export const trackShell = (sid: string, shellId: string): void => void (shells.get(sid) ?? shells.set(sid, new Set()).get(sid)!).add(shellId)

stageSubscribe(() => {
  if (!shells.size) return
  for (const sid of orphans(shells.keys(), stageGet().items)) {
    const ids = shells.get(sid)!
    shells.delete(sid); opened.delete(sid)
    for (const id of ids) void viewApi.closeShell(sid, id).catch(() => {})
  }
})
