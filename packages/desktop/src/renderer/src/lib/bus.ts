import type { PanelItem } from './panel'
/** App-wide event bus. Events: 'new-conversation' (⌘T), 'stop-run' (⌘.). Chat listens. 'open-onboarding' (Settings replay): the welcome tour listens. */
export const bus = new EventTarget()
export type BusEvent = 'new-conversation' | 'stop-run' | 'open-onboarding' | 'resume-setup' | 'refresh-chat' | 'open-computer' | 'show-side' | 'open-pane' | 'open-doc' | 'talk:toggle' | 'meeting:open' | 'meeting:seek' | 'reply-to' | 'quote-text' | 'chat-error' | 'apps:open' | 'navigate' | 'prefill' | 'new-crew' | 'take-control' | 'plugins:changed' | 'toggle-dev' | 'dictate-insert' | 'dictate-toggle' | 'dictate-cancel' | 'focus-composer' | 'toggle-sidebar' | 'cheatsheet' | 'attach-library' | 'close-focus' | 'omnibox' | 'page-handed-off'
/** 'page-handed-off' carries { botId, url }: a page was handed to a Bot (toolbar, drag, "@ this page"); whatever shows that page swaps it for the Bot's view. */
/** 'close-focus' (⌘W with no popover, menu or modal open): the focused split tile closes, else the open thread (Chat). See lib/closeKey.ts. */
/** 'focus-composer' carries { agentId } (a widget's Revise button). */
/** 'dictate-toggle' / 'dictate-cancel' (⌘D / Esc in the composer) carry the agentId string. */
/** 'dictate-insert' carries { agentId, text } (Fn-hold dictation: the composer inserts it at the cursor, no send). */
/** 'reply-to' carries { agentId, entryId, quote } (the composer shows a "Replying to" chip). */
/** 'quote-text' carries { agentId, text } (the composer inserts it as a Markdown quote). */
/** 'chat-error' carries { agentId, message } (Chat shows it in its error banner). */
/** 'meeting:open' / 'meeting:seek' carry { id, t } (a transcript link: open the meeting, then scroll to t ms). */
/** 'apps:open': an app was queued with openAppNext while the Apps page is already showing; it takes it. */
/** 'navigate' carries a navigate() target (for components that render outside the app context, e.g. Markdown links). */
/** 'new-crew': the More menu asked for a new crew; the sidebar opens the New crew dialog. */
/** 'show-side': open the chat's side panel. Chat is mounted, so the event is enough. */
/** 'open-pane': open the Bot panel on a tab. `requestPane` sets this; Chat consumes it. */
export type PaneRequest = { tab: string; focus?: string }
let panePending: PaneRequest | null = null
let paneNow: PaneRequest | null = null
const paneSubs = new Set<() => void>()
export const requestPane = (tab: string, focus?: string, emitNow = true): void => {
  panePending = { tab, focus }
  paneNow = panePending
  paneSubs.forEach((f) => f())
  if (emitNow) emit('open-pane')
}
export const consumePane = (): PaneRequest | null => { const p = panePending; panePending = null; return p }
export const notePane = (tab: string, focus?: string): void => { paneNow = { tab, focus }; paneSubs.forEach((f) => f()) }
export const currentPane = (): PaneRequest | null => paneNow
export const subscribePane = (cb: () => void): (() => void) => { paneSubs.add(cb); return () => paneSubs.delete(cb) }
/** 'open-doc': open a file in that chat's Bot panel Library (detail { agentId }). Stored too, for a chat that is not mounted yet. */
let docPending: { agentId: string; item: PanelItem } | null = null
export const requestDoc = (agentId: string, item: PanelItem): void => { docPending = { agentId, item }; emit('open-doc', { agentId }) }
export const consumeDoc = (agentId: string): PanelItem | null => { if (docPending?.agentId !== agentId) return null; const i = docPending.item; docPending = null; return i }
/** 'attach-library': put a Library file in that Bot's composer as an attachment (detail { agentId }). Stored too, for a composer that is not mounted yet. */
let attachPending: { agentId: string; id: string } | null = null
export const requestAttach = (agentId: string, id: string): void => { attachPending = { agentId, id }; emit('attach-library', { agentId }) }
export const consumeAttach = (agentId: string): string | null => { if (attachPending?.agentId !== agentId) return null; const id = attachPending.id; attachPending = null; return id }
let sidePending = false
/** Chat is not mounted yet (another page, or a different Bot is about to take the view). It consumes this on mount. */
export const requestSide = (): void => { sidePending = true }
export const peekSide = (): boolean => sidePending
export const consumeSide = (): void => { sidePending = false }
/** 'talk:toggle' carries the agentId as its detail (the /talk provider listens). */
export const emit = (name: BusEvent, detail?: unknown): void => { bus.dispatchEvent(new CustomEvent(name, { detail })) }
/** Subscribe; returns an unsubscribe function (use in useEffect cleanup). */
export function on(name: BusEvent, cb: (detail?: unknown) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent).detail)
  bus.addEventListener(name, h)
  return () => bus.removeEventListener(name, h)
}

/** Show a failed chat action (reaction, per-turn stop) in the chat's error banner instead of swallowing it. */
export const reportChatError = (agentId: string, e: unknown): void => emit('chat-error', { agentId, message: e instanceof Error ? e.message : String(e) })
