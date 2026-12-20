/** What Settings > Models shows about the Cursor SDK. `ready` = the SDK loads and a Cursor sign-in exists. Boathouse never sees the sign-in itself, only the SDK's status answer. */
export interface CursorSdkStatus {
  state: 'not_installed' | 'signed_out' | 'ready' | 'error'
  version?: string
  /** Plain sentence for the owner when not ready. */
  hint?: string
  /** The signed-in account's email, when the SDK says it. */
  email?: string
  enabled: boolean
  /** Cursor's SDK has no approval callback, so Boathouse cannot make it ask before a command or edit: Cursor decides. Always false today; the UI shows the "agent decides" chip from it. */
  enforcesAsk: boolean
  /** The models Cursor offers (empty until it is installed and signed in). */
  models: { id: string; label: string }[]
}

/** In-app Cursor sign-in: the owner opens `url` in a browser, and the SDK stores its own login. */
export interface CursorSdkLogin { phase: 'idle' | 'waiting' | 'done' | 'failed'; url?: string; error?: string }

/** Coding engines whose agent decides what to ask (CodeEngine.enforcesAsk false): the UI says so next to the engine select. */
export const ENGINES_THAT_DECIDE: readonly string[] = ['cursor']
export const AGENT_DECIDES_CHIP = 'Agent decides what to ask'
