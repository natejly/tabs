// Bot browser relay: shared by the server relay (plugins/boathouse-browser/relay.ts) and desktop main (main/botRelay*.ts).
/** Agent ids become a partition name: only the shapes the app mints (same rule as the Bot's headless profile folder). */
export const BOT_SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/
/** The Electron session a Bot's tabs live in. Never the owner's `persist:boathouse-web`. */
export const botPartition = (agentId: string): string => {
  if (!BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
  return `persist:bot-${agentId}`
}
/** The Bot id a bot partition names, or null for any other partition. */
export const botOfPartition = (p?: string): string | null => { const m = /^persist:bot-([A-Za-z0-9_-]{1,64})$/.exec(p ?? ''); return m ? m[1]! : null }

/**
 * The only CDP methods the relay carries. Everything else is refused on both ends. Includes only what boathouse-browser's tool/view/chromeimport use.
 * `Boathouse.reveal` is not CDP: it brings the Bot's tab to the front (handoff only).
 */
export const RELAY_METHODS: ReadonlySet<string> = new Set([
  'Target.createTarget', 'Target.closeTarget', 'Target.getTargets', 'Target.attachToTarget', 'Target.activateTarget',
  'Accessibility.enable', 'Accessibility.getFullAXTree',
  'DOM.focus', 'DOM.getContentQuads', 'DOM.resolveNode', 'DOM.scrollIntoViewIfNeeded',
  'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.insertText',
  'Page.enable', 'Page.navigate', 'Page.reload', 'Page.captureScreenshot', 'Page.getLayoutMetrics', 'Page.getNavigationHistory', 'Page.navigateToHistoryEntry', 'Page.bringToFront',
  'Runtime.evaluate', 'Runtime.callFunctionOn',
  'Storage.getCookies', 'Storage.setCookies',
  'Boathouse.reveal',
])
/** Methods that move a page to an address: the relay runs the SSRF check on their url. */
export const NAVIGATING_METHODS: ReadonlySet<string> = new Set(['Target.createTarget', 'Page.navigate'])

/** Server -> desktop. */
export interface RelayRequest { id: number; op: 'cdp'; agentId: string; method: string; params?: Record<string, unknown>; sessionId?: string }
/** Desktop -> server. `gone`: a Bot's last tab was closed by the owner, so its session is over. */
export type RelayReply = { id: number; ok: true; result?: unknown } | { id: number; ok: false; error: string } | { ev: 'gone'; agentId: string }
