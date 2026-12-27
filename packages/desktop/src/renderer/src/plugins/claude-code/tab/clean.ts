import { localeTag } from '../../../../../shared/i18n'
/** Worker text is untrusted: bidi controls and zero-width characters can reorder or hide what the owner reads (a command that looks harmless, a file name with a flipped extension). They are shown as visible `‹U+XXXX›` marks, never drawn. Also soft hyphens, Hangul fillers (blank-looking), line and paragraph separators and Unicode tag characters (invisible text). ZWJ (emoji joins) stays. */
// eslint-disable-next-line no-misleading-character-class -- the class is the list of characters to expose
const DANGEROUS = /[\u00AD\u061C\u115F\u1160\u200B\u200C\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]|[\u{E0000}-\u{E007F}]/gu
export const visible = (s: string): string => s.replace(DANGEROUS, (c) => `‹U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}›`)

/** One display cap for a very long block, with a visible note (a 300 KB message must not become one 300 KB DOM node). */
export function capped(s: string, max = 20_000): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n\n[${(s.length - max).toLocaleString(localeTag())} more characters not shown]`
}

/** The server logs a message it has no renderer for as "Claude Code <type>/<subtype>: {json}" (system/dev_intent, ...): engine plumbing, shown only in Dev mode. Notes with real wording (compaction, retries, denials, rate limits, sign-in) never match: they are not followed by a JSON object. */
export const isEngineNote = (e: { kind: string; text?: string }): boolean => e.kind === 'note' && /^Claude Code [a-z_]+(?:\/[a-z_]+)?: \{/.test(e.text ?? '')
/** The wake-from-sleep note older sessions carry; the server now only logs it. */
export const isSleepNote = (e: { kind: string; text?: string }): boolean => e.kind === 'note' && /^The computer was asleep for about \d+ min; activity clocks were restarted/.test(e.text ?? '')
/** Status chatter older sessions logged as transcript rows (restarts, crashes, failures, waiting for a computer, usage limits, a restart's relay). It is a notification and the tab's status line now; the rows already in old logs stay hidden. "Waiting on N background tasks" is the live row above the message box (SessionWork); the logged line goes stale the moment one ends. Genuine conversation (owner, Bot, model) never matches: it carries a `from`, and these texts are the server's own. */
const STATUS = /^(?:(?:Process ended|Provider error): (?:restarting|retrying)|Crashed \d+ times in \d+ minutes|Provider kept failing after|Failed: |Turn ended: |Usage limit (?:reached(?!\. (?:Retry after|Snoozed until) )|lifted)|Resumed by the owner before the limit lifted|Claude usage (?:limit reached|is near its limit)|Server restarted; Resume continues it|Stopped the .+ process left over from before the restart|\d+ queued messages? (?:is|are) kept and|\d+ queued messages? not delivered|The session did not confirm the interrupt in|Waiting for .+ to (?:come back|come online)|Waiting on \d+ background tasks?$)/
const RELAY = /^Relay: (?:Tabs restarted while you were working|The server restarted\.|The owner (?:approved|denied|answered) .*while Tabs was restarting)/
export const isStatusNote = (e: { kind: string; text?: string; from?: string }): boolean => e.kind === 'note' && (e.from === 'system' ? RELAY.test(e.text ?? '') : !e.from && STATUS.test(e.text ?? ''))
