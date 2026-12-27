import type { ToolStatus } from '@boathouse/protocol'
import { WRITERS, isCheckCommand, looksVerified } from './feel.js'

/** How a turn that ran tools ended, in words the owner can act on. Plain chat has none. */
export type Outcome = 'done' | 'partial' | 'blocked' | 'unverified'

/** One finished tool call of the turn, as the loop saw it. `wrote`: it changed or sent something. */
export interface CallRec { name: string; input: Record<string, unknown>; output: string; isError: boolean; status: ToolStatus; wrote: boolean; /** A shell call's own exit code (`output` is cut, so its footer may be gone). */ exit?: number; /** An approval card for it expired unanswered (its status is `cancelled`: nobody said no). */ expired?: boolean }

/** What a plugin knows that the loop does not (`outcomeHints`): open plan items, a passed check. Reasons are short codes, never owner copy. */
export interface OutcomeHints { partial?: string[]; blocked?: string[]; verified?: boolean }

const PARTIAL_ENDS = new Set(['round_limit', 'loop_detected', 'max_tokens', 'error', 'aborted', 'refusal'])
const WRITE_SURFACES = new Set(['host_shell', 'host_write', 'box_shell', 'automation_write', 'outbound', 'writes'])
// ponytail: a command-prefix guess, so `ls` and `cat` do not count as changes; a read through an odd command reads as a write (shows "Not verified").
const READISH = /^\s*(uname|date|whoami|id|hostname|uptime|ps|free|printenv|tree|jq|ls|cat|head|tail|grep|rg|find|pwd|echo|wc|which|stat|file|du|df|git\s+(status|log|diff|show|branch))\b/

const REDIRECTS = /(?<![0-9&])>{1,2}(?![>&])\s*(?!\/dev\/null)[^\s>&]/ // `echo x > file` is a write

/** Did this finished call change or send something? Reads, browsing and worker spawns do not. */
export function wroteBy(name: string, surface: string | undefined, input: Record<string, unknown>, readOnly?: boolean): boolean {
  if (readOnly) return false
  if (WRITERS.has(name)) return true
  if (!surface || !WRITE_SURFACES.has(surface)) return false
  const cmd = typeof input.command === 'string' ? input.command : typeof input.cmd === 'string' ? input.cmd : ''
  return !(surface.endsWith('shell') && READISH.test(cmd) && !REDIRECTS.test(cmd))
}

/** A change there is something to look at afterwards: a file or a shell command. A send or a saved note is confirmed by its own result. */
export const checkable = (calls: CallRec[]): boolean => calls.some((c) => c.status === 'done' && c.wrote && (WRITERS.has(c.name) || typeof c.input.command === 'string'))

/** Where the last successful file write sits, -1 when there is none. */
export const lastFileWrite = (calls: { name: string; isError: boolean }[]): number => calls.reduce((at, c, n) => (!c.isError && WRITERS.has(c.name) ? n : at), -1)

/** A call that failed or was denied and was never followed by a successful call of the same tool. */
const unresolved = (calls: CallRec[], bad: (c: CallRec) => boolean): string[] =>
  [...new Set(calls.flatMap((c, i) => (bad(c) && !calls.slice(i + 1).some((n) => n.name === c.name && n.status === 'done') ? [c.name] : [])))]

/** Blocked > partial > unverified > done. Pure: the loop gives it what it saw, plugins add hints. */
export function turnOutcome(i: { reason: string; calls: CallRec[]; finalText: string; hints?: OutcomeHints[] }): { outcome: Outcome | undefined; reasons: string[] } {
  if (!i.calls.length) return { outcome: undefined, reasons: [] }
  const hints = i.hints ?? []
  const denied = [...unresolved(i.calls, (c) => c.status === 'denied').map((n) => `denied:${n}`), ...unresolved(i.calls, (c) => !!c.expired).map((n) => `expired:${n}`)]
  const blocked = [...(i.reason === 'denials_stop' ? ['denials_stop'] : []), ...denied, ...hints.flatMap((h) => h.blocked ?? [])]
  const partial = [...(PARTIAL_ENDS.has(i.reason) ? [i.reason] : []), ...unresolved(i.calls, (c) => c.status === 'error').map((n) => `failed:${n}`), ...hints.flatMap((h) => h.partial ?? [])]
  if (blocked.length) return { outcome: 'blocked', reasons: blocked }
  // A closing question with work still open: the Bot is waiting on the owner.
  if (partial.length && /\?\s*$/.test(i.finalText.trim())) return { outcome: 'blocked', reasons: ['question', ...partial] }
  if (partial.length) return { outcome: 'partial', reasons: partial }
  // A check counts only when nothing was written after it.
  const lastWrite = i.calls.reduce((at, c, n) => (c.status === 'done' && c.wrote && !isCheckCommand(c.input) ? n : at), -1)
  const verified = hints.some((h) => h.verified) || i.calls.some((c, n) => n > lastWrite && looksVerified(c.name, c.input, c.output, c.isError, i.calls.slice(0, n), c.exit))
  if (i.calls.some((c) => c.status === 'done' && c.wrote) && !verified) return { outcome: 'unverified', reasons: ['unverified_write'] }
  return { outcome: 'done', reasons: [] }
}
