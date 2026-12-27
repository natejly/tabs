import { markComposeRequest } from './composeRequest'
import { openPanel, type PanelName } from './stage'
/** App-wide event bus. Events: 'open-box' (⌘T), 'stop-run' (⌘.). Chat listens. 'open-onboarding' (Settings replay) opens setup, at detail.step when given; 'setup-closed' follows finish. */
export const bus = new EventTarget()
export type BusEvent = 'bookmarks' | 'open-history' | 'open-downloads' | 'open-task-manager' | 'open-box' | 'open-link' | 'new-tab' | 'theme-picker' | 'new-window' | 'newtab-focus' | 'newtab-text' | 'stop-run' | 'open-onboarding' | 'setup-closed' | 'resume-setup' | 'refresh-chat' | 'open-computer' | 'open-pane' | 'stage:open' | 'meeting:open' | 'meeting:seek' | 'reply-to' | 'quote-text' | 'chat-error' | 'apps:open' | 'composer-add-image' | 'composer-add-files' | 'composer-append' | 'code-add-files' | 'navigate' | 'prefill' | 'edit-queued' | 'code-edit-queued' | 'code-insert' | 'code-compose' | 'new-crew' | 'take-control' | 'plugins:changed' | 'toggle-dev' | 'dictate-insert' | 'dictate-toggle' | 'dictate-cancel' | 'talk:toggle' | 'focus-composer' | 'cheatsheet' | 'attach-library' | 'close-focus' | 'omnibox' | 'tab-search' | 'page-handed-off' | 'hand-page' | 'code:update' | 'code:git' | 'code:branches' | 'code:open-file' | 'code:open-diff' | 'rename-item' | 'send-next' | 'composer-send' | 'cite-selection' | 'recent-switch' | 'code:details' | 'code:link-pr' | 'code:side' | 'code:finder' | 'code:open-editor' | 'code:step-turn' | 'open-workflows' | 'code:open-view' | 'code-resume' | 'code:continue' | 'code-send-queued' | 'code:run-action' | 'web-reload' | 'attach-files' | 'strip-act' | 'stage-history' | 'entry' | 'open-waiting' | 'open-update' | 'integrations:open'
/** 'entry' carries the transcript entry (an Entry) the window's one global stream just delivered, so a view needs no stream of its own to hear it. */
/** 'code:finder' carries { mode: 'file' | 'text' } (⌘K's Go to file / Search in files; the front coding session tab opens its Finder and Esc returns to the palette). */
/** 'rename-item' carries the id of the focused sidebar item (F2; the Sidebar opens its rename box). 'send-next': send the message in the box (⌘⇧Enter; the visible Composer listens). */
/** 'new-tab' carries { profile? } (the profile the New tab opens its page in). 'new-window' carries { private } (a browser window of its own, or a private one). */
/** 'hand-page' carries { botId, itemId }: a page's icon was dropped on a Bot in the rail; that page opens its hand-off sheet with the Bot preselected. */
/** 'page-handed-off' carries { botId, url }: a page was handed to a Bot (toolbar, drag); whatever shows that page swaps it for the Bot's view. */
/** 'close-focus' (⌘W with no popover, menu or modal open) carries { web, handled }: a listener that closes or hides something sets `handled`; if none does, context.tsx closes the window. See lib/closeKey.ts and shared/closeAction.ts. */
/** 'focus-composer' carries { agentId } (a widget's Revise button). */
/** 'talk:toggle' carries a Bot id: start or end a Talk mode call with it (/talk, the palette). */
/** 'dictate-toggle' / 'dictate-cancel' (⌘D / Esc in a message box, or its mic button) carry the composer's target id. */
/** 'dictate-insert' carries { agentId, text }: the words a recording produced; the composer with that target id puts them at the caret. */
/** 'reply-to' carries { agentId, entryId, quote } (the composer shows a "Replying to" chip). */
/** 'quote-text' carries { agentId, text, ask? } (the composer inserts it as a Markdown quote, then `ask`). */
/** 'chat-error' carries { agentId, message } (Chat shows it in its error banner). */
/** 'meeting:open' / 'meeting:seek' carry { id, t } (a transcript link: open the meeting, then scroll to t ms). */
/** 'composer-send' carries { agentId }: send what is in that Bot's composer now (an annotation sent with Cmd/Ctrl+Enter). */
/** 'composer-add-image' carries { agentId, image: ImageInput } (a page annotation's cropped screenshot). */
/** 'composer-add-files' carries { agentId, files: File[] } (a SnapShot's window text): they attach like dropped files. */
/** 'composer-append' carries { agentId, text } (a template's prompt: added to the end of the draft). 'code-add-files' carries { sessionId, files: File[] } (a coding tab's composer attaches them). */
/** 'integrations:open': an integration id was queued with openIntegrationNext while Settings > Integrations is already showing; it takes it. */
/** 'apps:open': an app was queued with openAppNext while the Apps page is already showing; it takes it. */
/** 'navigate' carries a navigate() target (for components that render outside the app context, e.g. Markdown links). */
/** 'new-crew': the More menu asked for a new crew; the sidebar opens the New crew dialog. */
/** 'open-pane': a Details/Computer handoff click happened (the Computer panel re-checks its box). */
let selected: string | null = null
/** context.tsx tells the bus which Bot or crew is selected; requestPane opens its panel on the Stage. */
export const noteSelected = (id: string | null): void => { selected = id }
export const requestPane = (tab: PanelName, _focus?: string, emitNow = true): void => {
  if (!selected) return
  openPanel(selected, tab)
  if (emitNow) emit('open-pane')
}
/** 'attach-library': put a Library file in that Bot's composer as an attachment (detail { agentId }). Stored too, for a composer that is not mounted yet. */
let attachPending: { agentId: string; id: string } | null = null
export const requestAttach = (agentId: string, id: string): void => { attachPending = { agentId, id }; emit('attach-library', { agentId }) }
export const consumeAttach = (agentId: string): string | null => { if (attachPending?.agentId !== agentId) return null; const id = attachPending.id; attachPending = null; return id }
export const emit = (name: BusEvent, detail?: unknown): void => { bus.dispatchEvent(new CustomEvent(name, { detail })) }
/** Subscribe; returns an unsubscribe function (use in useEffect cleanup). */
export function on(name: BusEvent, cb: (detail?: unknown) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent).detail)
  bus.addEventListener(name, h)
  return () => bus.removeEventListener(name, h)
}

/** Show a failed chat action (reaction, per-turn stop) in the chat's error banner instead of swallowing it. */
export const reportChatError = (agentId: string, e: unknown): void => emit('chat-error', { agentId, message: e instanceof Error ? e.message : String(e) })
/** ⌘T > "Start a coding task…": open the Bot's Sessions panel and put the cursor in its composer. Stored too, for a panel that is not mounted yet. */
export const requestCodeComposer = (botId: string): void => { markComposeRequest(); openPanel(botId, 'Sessions'); emit('code-compose') }
export { consumeComposerFocus } from './composeRequest'
