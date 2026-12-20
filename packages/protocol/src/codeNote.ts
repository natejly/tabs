/** A coding session changed to a state the owner may want to hear about (SSE channel `codenote`). One per state change, already coalesced and gated by Settings → Coding on the server. */
export const CODE_NOTE_KINDS = ['needs', 'finished', 'failed', 'merged', 'offline', 'restarting', 'media'] as const
export type CodeNoteKind = (typeof CODE_NOTE_KINDS)[number]
/** What a `needs` note is waiting for. */
export type CodeNoteAsk = 'approval' | 'question' | 'plan'
export interface CodeNote {
  sessionId: string
  agentId: string
  kind: CodeNoteKind
  ask?: CodeNoteAsk
  /** The approval an `approval` ask is waiting on: the desktop swaps that approval's own banner for this one (which opens the tab) and closes it when the approval is answered anywhere. */
  approvalId?: string
  /** The session's title, cleaned: one line, no control, hidden or bidi characters, at most CODE_NOTE_TITLE_MAX. Never worker output beyond this. */
  title: string
  /** How the desktop tells the owner (Settings > Coding): the banner, a sound, or both. Absent reads as `both`, the old behaviour. */
  how?: CodeNotifyHow
  /** An in-app toast instead of a banner while the app has focus on another tab (Settings > Coding). */
  toast?: boolean
  /** Headline the banner and phone push show: fixed words plus the title. */
  text: string
}
export const CODE_NOTE_TITLE_MAX = 80

/** Settings → Coding → Notifications. */
export const CODE_NOTIFY_MODES = ['all', 'needs', 'off'] as const
export type CodeNotifyMode = (typeof CODE_NOTIFY_MODES)[number]
export const DEFAULT_CODE_NOTIFY: CodeNotifyMode = 'all'
export const CODE_NOTIFY_LABELS: Record<CodeNotifyMode, string> = { all: 'Everything', needs: 'Only when it needs me', off: 'Off' }
/** Settings > Coding > Notifications: what an allowed note does on this Mac (T3's Notifications, Sound only, Notifications and sound). */
export const CODE_NOTIFY_HOWS = ['both', 'banner', 'sound'] as const
export type CodeNotifyHow = (typeof CODE_NOTIFY_HOWS)[number]
export const CODE_NOTIFY_HOW_LABELS: Record<CodeNotifyHow, string> = { both: 'Banner and sound', banner: 'Banner only', sound: 'Sound only' }
export const codeNotifyHow = (v: unknown): CodeNotifyHow => ((CODE_NOTIFY_HOWS as readonly unknown[]).includes(v) ? (v as CodeNotifyHow) : 'both')
/** A stored value that is not one of the modes (hand-edited, from a newer build) reads as the default. */
export const codeNotifyMode = (v: unknown): CodeNotifyMode => ((CODE_NOTIFY_MODES as readonly unknown[]).includes(v) ? (v as CodeNotifyMode) : DEFAULT_CODE_NOTIFY)
/** Does this setting let a note of `kind` through? */
export const codeNoteAllowed = (mode: CodeNotifyMode, kind: CodeNoteKind): boolean => mode === 'all' || (mode === 'needs' && kind === 'needs')

/** The words of a note. Fixed per state; only the cleaned title varies. */
export function codeNoteText(kind: CodeNoteKind, ask: CodeNoteAsk | undefined, title: string): string {
  const head = kind === 'needs'
    ? ask === 'approval' ? 'Needs your approval' : ask === 'plan' ? 'Needs you to review a plan' : ask === 'question' ? 'Has a question for you' : 'Needs you'
    : kind === 'finished' ? 'Finished' : kind === 'failed' ? 'Failed' : kind === 'offline' ? 'Waiting for its computer to come back' : kind === 'restarting' ? 'Restarting' : kind === 'media' ? 'Sent you something' : 'Pull request merged'
  return title ? `${head}: ${title}` : head
}

export type CodeDelivery = 'native' | 'toast' | 'none'
/**
 * Where a note goes on the desktop. The owner looking at that session's tab (window focused and shown, the tab on screen) hears nothing.
 * In the app on another tab it is the system banner, or an in-app toast when the owner asked for toasts. Away, it is always the banner.
 */
export function codeDelivery(o: { focused: boolean; visible: boolean; viewing: boolean; toast?: boolean }): CodeDelivery {
  if (o.focused && o.visible) return o.viewing ? 'none' : o.toast ? 'toast' : 'native'
  return 'native'
}
