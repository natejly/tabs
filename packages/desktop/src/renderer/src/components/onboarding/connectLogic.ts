import type { ClaudePlanStatus } from '@boathouse/protocol'

export type Route = 'claude' | 'chatgpt' | 'key'
export type Phase = 'idle' | 'connecting' | 'connected' | 'failed'
export const KEY_MIN = 8
export const keyOk = (k: string): boolean => k.trim().length >= KEY_MIN

export const ACT: Record<Route, string> = { claude: 'Use Claude plan', chatgpt: 'Sign in with ChatGPT', key: 'Save key' }
export const OK: Record<Route, string> = { claude: 'Connected through your Claude plan.', chatgpt: 'Signed in with ChatGPT.', key: 'Key saved on this Mac.' }
export const FAIL: Record<Route, string> = {
  claude: 'I could not reach Claude Code. Open it once, sign in, then try again.',
  chatgpt: 'The sign-in did not finish. Close the browser tab and try again.',
  key: 'That key did not work. Check you copied all of it, then try again.',
}
export const NOT_INSTALLED = 'I could not find Claude Code on this Mac. Install it, sign in, then try again.'

/** Pebble's mood while the owner works through a route. */
export const phaseMood = (p: Phase): 'idle' | 'thinking' | 'happy' | 'sad' => (p === 'connecting' ? 'thinking' : p === 'connected' ? 'happy' : p === 'failed' ? 'sad' : 'idle')

/** What the Claude card says about this Mac, from the plan plugin's own check (`claude auth status`, never a token). null status = the check itself could not run. */
export function claudeFound(st: ClaudePlanStatus | null): { text: string; ok: boolean } {
  if (!st) return { text: 'Could not check for Claude Code', ok: false }
  if (st.state === 'not_installed') return { text: 'Claude Code not found on this Mac', ok: false }
  if (st.state === 'signed_in') return { text: `Found Claude Code on this Mac${st.plan ? ` (${st.plan} plan)` : ''}`, ok: true }
  return { text: st.state === 'expired' ? 'Found Claude Code, sign-in expired' : 'Found Claude Code, not signed in', ok: false }
}

/** After a fresh status check: ready to switch the plan on, or the plain reason it is not. */
export function claudeReady(st: ClaudePlanStatus | null): { ok: true } | { ok: false; text: string } {
  if (st?.state === 'signed_in') return { ok: true }
  return { ok: false, text: st?.state === 'not_installed' ? NOT_INSTALLED : FAIL.claude }
}

/** Already connected before this visit (Back and forward again): the route needs no action. */
export const claudeOn = (st: ClaudePlanStatus | null): boolean => st?.state === 'signed_in' && st.enabled
