import type { ClaudePlanStatus } from '@boathouse/protocol'
import type { Badge } from '../../lib/providerStates'

export interface ClaudeState {
  badge: Badge
  /** Plain steps still to do, in order. */
  steps: ('install' | 'signin')[]
  /** The button that finishes the job: turn the plan on, turn it off, or none. */
  action: 'enable' | 'disable' | null
  /** Switched on while the CLI is no longer signed in: still offer to turn it off. */
  canTurnOff: boolean
  /** "Max plan" while connected. */
  planLine: string | null
  /** Routines and the like cannot use this plan: shown when connected or signed in. */
  showLimits: boolean
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

export function claudeState(st: ClaudePlanStatus): ClaudeState {
  const signedIn = st.state === 'signed_in'
  const connected = signedIn && st.enabled
  const badge: Badge = connected ? { text: 'Connected', cls: 'ok' } : st.state === 'expired' ? { text: 'Sign-in expired', cls: 'bad' } : { text: 'Not connected', cls: '' }
  return {
    badge,
    steps: signedIn ? [] : st.state === 'not_installed' ? ['install', 'signin'] : ['signin'],
    action: connected ? 'disable' : signedIn ? 'enable' : null,
    canTurnOff: st.enabled && !signedIn,
    planLine: connected && st.plan ? `${cap(st.plan)} plan` : null,
    showLimits: signedIn,
  }
}

export const CLAUDE_LOGIN = 'claude auth login'
export const CLAUDE_INSTALL_URL = 'https://claude.com/claude-code'
export const CLAUDE_LIMITS = "Chats, routines, heartbeats, voice and other background work all run on your Claude plan and count against its usage limits."
