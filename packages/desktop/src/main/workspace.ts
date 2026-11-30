import type { WorkspaceInfo } from '@boathouse/protocol'

// Which server this run uses when a home (remote) server is configured. Pure (no electron) so it can be unit-tested.
// The choice is fixed for the run: switching either way relaunches the app (see main/server.ts).

/** How long home gets to answer /health at launch before the owner is asked (a restart usually takes less). */
export const LAUNCH_WAIT_MS = 30_000
/** Mid-run: probe this often while home is healthy. */
export const HEALTHY_BEAT_MS = 12_000
/** Mid-run: this long of unbroken failures and the banner also offers "Switch backend…" / "Work locally". */
export const SUSTAINED_OUTAGE_MS = 120_000
/** Retry schedule while home is down, capped at the last step. */
export const RETRY_STEPS_MS = [1000, 2000, 4000, 8000, 16_000, 30_000]
/** Delay before retry number `attempt` (0-based), ±20% jitter so many clients don't hit a restarting server together. */
export const retryDelayMs = (attempt: number, rand: () => number = Math.random): number =>
  Math.round(RETRY_STEPS_MS[Math.min(Math.max(0, attempt), RETRY_STEPS_MS.length - 1)]! * (0.8 + 0.4 * rand()))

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

/** Mid-run watch on home. A failure starts the clock and the retry ladder; one OK resets both. Never "drops" on its own: the owner decides. */
export interface Watch { failSince: number | null; attempt: number }
export const WATCH_OK: Watch = { failSince: null, attempt: 0 }
export function watchStep(w: Watch, ok: boolean, now: number, rand: () => number = Math.random): { watch: Watch; delayMs: number; sustained: boolean } {
  if (ok) return { watch: WATCH_OK, delayMs: HEALTHY_BEAT_MS, sustained: false }
  const failSince = w.failSince ?? now
  return { watch: { failSince, attempt: w.attempt + 1 }, delayMs: retryDelayMs(w.attempt, rand), sustained: now - failSince >= SUSTAINED_OUTAGE_MS }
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
