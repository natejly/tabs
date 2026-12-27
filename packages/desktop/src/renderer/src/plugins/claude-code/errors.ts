import { CODE_LOCAL_MACHINE } from '@boathouse/protocol'
import { shownError } from '../../lib/visibility'

/** What went wrong with a coding session, in plain words, for the owner. Dev mode keeps the raw text (shownError). The coding tab is the developer's own surface, so a cause we can name is named. */
const RULES: [RegExp, (m: RegExpExecArray, raw: string) => string][] = [
  [/\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN)\b(?:[^\n]*?(\d{1,3}(?:\.\d{1,3}){3}:\d+|[\w.-]+\.[a-z]{2,}(?::\d+)?))?/, (m, raw) => {
    const why = ({ ECONNREFUSED: 'connection refused', ENOTFOUND: 'host not found', ETIMEDOUT: 'timed out', ECONNRESET: 'connection reset', EAI_AGAIN: 'network lookup failed' } as Record<string, string>)[m[1]!]
    const host = m[2]
    return !host || /anthropic|claude/i.test(raw) ? `Couldn't reach the Claude service (${why})` : `Couldn't connect to ${host} (${why})`
  }],
  [/usage limit|rate.?limit|\b429\b/i, () => 'Claude usage limit reached'],
  [/overloaded|\b529\b|\b50[023]\b/i, () => 'The Claude service is busy or down right now'],
  [/not logged in|invalid api key|authentication|unauthori[sz]ed|\b401\b|sign in/i, () => "Claude isn't signed in. Sign in again, then retry"],
  [/exited with code (\d+)/i, (m) => `Claude Code stopped unexpectedly (exit code ${m[1]})`],
  [/error_max_turns/, () => 'It hit the turn limit'],
  [/Budget of \$[\d.]+ reached|Session budget reached/, (m) => m[0]], // sessions that ended before money limits were removed
  [/error_during_execution/, () => 'The turn failed partway through'],
  [/ENOSPC|no space left/i, () => 'The disk is full'],
]

export function codeError(raw: string, dev: boolean): string {
  if (dev) return raw
  for (const [re, say] of RULES) { const m = re.exec(raw); if (m) return say(m, raw) }
  return shownError(raw, false)
}

const SETUP_AGENT = { 'claude-code': 'claude', codex: 'codex', 'cursor-cli': 'cursor', grok: 'grok' } as const
/** The setup page's agent for an error that means the CLI is missing or signed out; nothing for a session on another computer, which the page cannot set up. */
export function setupAgentFor(s: { engine?: string; machineId?: string; error?: string }): (typeof SETUP_AGENT)[keyof typeof SETUP_AGENT] | undefined {
  if (!s.error || (s.machineId && s.machineId !== CODE_LOCAL_MACHINE)) return undefined
  if (!/not (logged|signed) in|isn't signed in|\/login\b|login required|is not installed|sign in|authentication|unauthori[sz]ed|\b401\b/i.test(s.error) || /\b(gh|glab|az|tea|git)\b/i.test(s.error)) return undefined
  return SETUP_AGENT[(s.engine ?? 'claude-code') as keyof typeof SETUP_AGENT]
}
