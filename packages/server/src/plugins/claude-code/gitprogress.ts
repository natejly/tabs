import { redactSecrets } from '../../redact.js'

/** What a running Commit / Push / Open PR is doing now, for the sheet to poll: the phase, the hook git is running and its last output line, and a handle to cancel it. One per session. */
export interface Prog { phase: string; hook?: string; line?: string; since: number; ac: AbortController; sink(chunk: string): void }
const live = new Map<string, Prog>()

/** Git writes progress with `\r` and hook output with `\n`: keep the last non-empty line, secrets redacted. */
export const lastLine = (chunk: string, prev?: string): string | undefined => {
  const l = chunk.split(/[\r\n]+/).map((x) => x.trim()).filter(Boolean).pop()
  return l ? redactSecrets(l).slice(0, 200) : prev
}

export function startProg(sid: string, phase: string, hook?: string): Prog {
  const p: Prog = { phase, ...(hook ? { hook } : {}), since: Date.now(), ac: new AbortController(), sink(c) { p.line = lastLine(c, p.line) } }
  live.set(sid, p)
  return p
}
export const endProg = (sid: string, p: Prog): void => { if (live.get(sid) === p) live.delete(sid) }
export const progOf = (sid: string): { active: boolean; phase?: string; hook?: string; line?: string; secs?: number } => {
  const p = live.get(sid)
  return p ? { active: true, phase: p.phase, ...(p.hook ? { hook: p.hook } : {}), ...(p.line ? { line: p.line } : {}), secs: Math.floor((Date.now() - p.since) / 1000) } : { active: false }
}
/** Stops the running git child (its signal); finished commits stay. False when nothing runs. */
export const cancelProg = (sid: string): boolean => { const p = live.get(sid); if (!p) return false; p.ac.abort(); return true }
