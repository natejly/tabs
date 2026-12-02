// Crash recovery and error excerpts for the runner. Restart bookkeeping only; the runner does the respawn.
import { scrubSecrets } from '@boathouse/protocol'
import { redactSecrets } from '../../redact.js'

export const MAX_RESTARTS = 3
export const RESTART_WINDOW_MS = 5 * 60_000
export const CONTINUE_AFTER_CRASH = 'You were interrupted (the process ended). Continue where you left off.'
export const CONTINUE_AFTER_PAUSE = 'Continue where you left off.'
/** The runner's stderr tail size. */
export const STDERR_KEEP = 8192

const restarts = new Map<string, number[]>()
/** Records a restart and returns its number (1..MAX), or undefined when the session already restarted MAX times in the window. */
export function allowRestart(id: string, now: number): number | undefined {
  const recent = (restarts.get(id) ?? []).filter((t) => now - t < RESTART_WINDOW_MS)
  if (recent.length >= MAX_RESTARTS) { restarts.set(id, recent); return undefined }
  recent.push(now)
  restarts.set(id, recent)
  return recent.length
}
export const forgetRestarts = (id: string): void => void restarts.delete(id)

const ERRORISH = /error|fail|fatal|exception|denied|refused|invalid|overloaded|limit|unauthori[sz]ed|not found|panic|\b[45]\d\d\b/i
// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[[0-9;]*m/g
/** The last error-like line of a stderr tail (else its last line), one line, secret-scrubbed, at most 512 chars. Empty when there is no stderr. */
export function errorExcerpt(tail: string | undefined): string {
  const lines = (tail ?? '').split('\n').map((x) => x.replace(SGR, '').trim()).filter(Boolean)
  const pick = [...lines].reverse().find((x) => ERRORISH.test(x)) ?? lines[lines.length - 1] ?? ''
  return redactSecrets(scrubSecrets(pick.slice(0, 2000))).slice(0, 512)
}
