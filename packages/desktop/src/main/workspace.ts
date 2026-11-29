import type { WorkspaceInfo } from '@boathouse/protocol'

// Which server this run uses when a home (remote) server is configured. Pure (no electron) so it can be unit-tested.
// The choice is fixed for the run: switching either way relaunches the app (see main/server.ts).

/** How long home gets to answer /health at launch, and how long it must keep failing before a running app calls it dropped. */
export const HOME_WAIT_MS = 8000

/** 'home' / 'local' are final for the run; 'probing' and 'asking' are the undecided states. */
export type LaunchState = 'probing' | 'asking' | 'home' | 'local'
export type LaunchEvent = 'ok' | 'wait-elapsed' | 'work-locally' | 'keep-trying'

/** No home configured, or the relaunch asked for local: decided at once. Otherwise probe home. */
export const startState = (o: { configured: boolean; forceLocal: boolean }): LaunchState =>
  !o.configured || o.forceLocal ? 'local' : 'probing'

/**
 * probing --ok--> home; probing --wait-elapsed--> asking; asking --work-locally--> local; asking --keep-trying--> probing.
 * 'ok' while asking is ignored on purpose: the owner was asked, their answer decides (a stale prompt must not contradict the run).
 * 'home' and 'local' ignore everything, so a late OK after going local cannot flip the run.
 */
export function step(s: LaunchState, ev: LaunchEvent): LaunchState {
  if (s === 'probing') return ev === 'ok' ? 'home' : ev === 'wait-elapsed' ? 'asking' : s
  if (s === 'asking') return ev === 'work-locally' ? 'local' : ev === 'keep-trying' ? 'probing' : s
  return s
}

/** Mid-run watch on home: the first failure starts the clock; still failing HOME_WAIT_MS later means dropped. One OK resets it. */
export function nextDrop(failSince: number | null, ok: boolean, now: number): { failSince: number | null; dropped: boolean } {
  if (ok) return { failSince: null, dropped: false }
  const since = failSince ?? now
  return { failSince: since, dropped: now - since >= HOME_WAIT_MS }
}

/** "Try home again": relaunch into the home workspace only when home answers; otherwise stay and say so. */
export async function tryHome(check: () => Promise<boolean>, relaunchHome: () => void): Promise<{ ok: boolean; error?: string }> {
  if (!(await check().catch(() => false))) return { ok: false, error: "Still can't reach your home server. Staying in the local workspace." }
  relaunchHome()
  return { ok: true }
}

const FLAG = '--workspace=local'

/** True when this launch was asked to start in the local workspace (a relaunch from the prompt). */
export const wantsLocal = (argv: readonly string[]): boolean => argv.includes(FLAG)

/** argv for the relaunch: everything the app was started with, minus any earlier workspace flag, plus the flag for local. */
export const relaunchArgs = (argv: readonly string[], target: 'home' | 'local'): string[] => {
  const rest = argv.filter((a) => a !== FLAG)
  return target === 'local' ? [...rest, FLAG] : rest
}

export const workspaceInfo = (run: 'home' | 'local', homeUrl: string | undefined): WorkspaceInfo =>
  run === 'home' ? { mode: 'remote', fallback: false, homeUrl } : { mode: 'local', fallback: !!homeUrl, ...(homeUrl && { homeUrl }) }
