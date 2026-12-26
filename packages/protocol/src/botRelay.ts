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
  // Read-only lookups: the element drawn at a point (the click's cover check), the iframe element that holds a frame, and the frame tree (iframe content is read per frame, see session.ts snapshot).
  'DOM.getNodeForLocation', 'DOM.getFrameOwner', 'Page.getFrameTree', 'DOM.describeNode',
  'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.insertText',
  'Page.enable', 'Page.navigate', 'Page.reload', 'Page.captureScreenshot', 'Page.getLayoutMetrics', 'Page.getNavigationHistory', 'Page.navigateToHistoryEntry', 'Page.bringToFront',
  'Runtime.evaluate', 'Runtime.callFunctionOn',
  'Storage.getCookies', 'Storage.setCookies',
  // Bot's own tabs only (see OWNER_TAB_METHODS): a file into a file input, answer a JS dialog, viewport and colour-scheme emulation.
  'DOM.setFileInputFiles', 'Page.handleJavaScriptDialog', 'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia',
  'Boathouse.reveal',
  // Preview tabs (loopback dev servers, partition agentpreview:<agentId>): open or re-point one, and `evaluate` (a script of the Bot's own, run on a preview tab only: main refuses it anywhere else).
  'Boathouse.openPreview', 'Boathouse.evaluate',
  // Page state main keeps for a Bot's tab: console and failed loads (drained), pending dialog and loading. Never a CDP call into the page, so a blocking alert() cannot hang them.
  'Boathouse.console', 'Boathouse.status', 'Boathouse.resetView',
  // Failed loads and error logs since a point, without draining them, and whether a request is in flight.
  'Boathouse.errors',
  // The files this Bot's pages offered that the owner let it save (name, path, size), newest first.
  'Boathouse.downloads',
  // Screen recording of a Bot's own tab (the owner's handed tab is refused): start, and stop with the saved file's path.
  'Boathouse.recStart', 'Boathouse.recStop',
  // What happened outside the Bot's own call since it last asked (drained): a download the owner was asked about, declined or that was refused, and a popup that opened as a new tab. Text only, never page data.
  'Boathouse.notes',
  // Owner tabs (see OWNER_TAB_METHODS): list what the owner has open (title and address only), take a tab the owner handed over, give it back, open a page in an owner tab, drop every grant of this Bot.
  'Boathouse.ownerTabs', 'Boathouse.takeTab', 'Boathouse.giveTab', 'Boathouse.openOwner', 'Boathouse.releaseAll',
  // The sign-in offer on a handoff card: how many cookies the owner's Browser tab session holds for a site (a count, never a value), and the owner's one-click share of that site's login into this Bot (main sends the values to the server itself).
  'Boathouse.ownerLogin', 'Boathouse.ownerLogins', 'Boathouse.shareLogin',
])
/**
 * What a Bot may do on a tab of the owner's own session while that tab is handed to it. A subset of RELAY_METHODS: the normal high-level browse actions
 * (read the page, click, type, scroll, navigate within the site). No cookie or storage method, no opening or closing tabs, none of the Boathouse.* calls,
 * no file into a file input, no dialog answers and no viewport or colour-scheme change (those are the Bot's own tab only).
 */
const BOT_TAB_ONLY: ReadonlySet<string> = new Set(['DOM.setFileInputFiles', 'Page.handleJavaScriptDialog', 'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia'])
export const OWNER_TAB_METHODS: ReadonlySet<string> = new Set([...RELAY_METHODS].filter((m) => !m.startsWith('Storage.') && !m.startsWith('Boathouse.') && m !== 'Target.createTarget' && m !== 'Target.closeTarget' && !BOT_TAB_ONLY.has(m)))
/** Page script that touches cookies or storage: refused on an owner tab even though the tool's own scripts never do (defence in depth for the one method that runs arbitrary JS). */
const STORAGE_JS = /cookie|localstorage|sessionstorage|indexeddb|cachestorage|\bcaches\b|serviceworker|navigator\.credentials/i
/** Why a CDP call is refused on an owner tab, or null when it may run. */
export function ownerTabDenied(method: string, params: Record<string, unknown> = {}): string | null {
  if (!OWNER_TAB_METHODS.has(method)) return `${method} is not available on your tab`
  if (method === 'Runtime.evaluate' || method === 'Runtime.callFunctionOn') {
    const src = `${typeof params.expression === 'string' ? params.expression : ''}\n${typeof params.functionDeclaration === 'string' ? params.functionDeclaration : ''}`
    if (STORAGE_JS.test(src)) return 'Reading cookies or storage is not available on your tab'
  }
  return null
}
/** The only editor commands a key event may carry. paste reads the owner's system clipboard with no permission check; copy and cut write page-chosen text to it. */
export const KEY_COMMANDS: ReadonlySet<string> = new Set(['selectAll', 'undo', 'redo'])
/** Why an `Input.dispatchKeyEvent` is refused for its `commands`, or null. Any tab, Bot's own or the owner's. */
export function keyCommandsDenied(params: Record<string, unknown> = {}): string | null {
  const c = params.commands
  if (c === undefined) return null
  if (!Array.isArray(c) || c.some((x) => typeof x !== 'string' || !KEY_COMMANDS.has(x))) return 'That key command is not available: a Bot never pastes, copies or cuts'
  return null
}
/** Whether a bare key event is a clipboard chord. On Linux and Windows Chromium runs it from the key code alone, no `commands` needed (on a Mac the system adds the command). */
export function clipboardChord(p: { windowsVirtualKeyCode?: unknown; modifiers?: unknown }): 'paste' | 'copy' | null {
  const m = Number(p.modifiers) || 0, vk = p.windowsVirtualKeyCode
  if (vk === 45) return m & 8 ? 'paste' : m & 6 ? 'copy' : null // Insert
  if (vk === 46) return m & 8 ? 'copy' : null // shift+Delete cuts
  return !(m & 6) ? null : vk === 86 ? 'paste' : vk === 67 || vk === 88 ? 'copy' : null
}
/** Methods that move a page to an address: the relay runs the SSRF check on their url. */
export const NAVIGATING_METHODS: ReadonlySet<string> = new Set(['Target.createTarget', 'Page.navigate'])

/** Server -> desktop. */
export interface RelayRequest { id: number; op: 'cdp'; agentId: string; method: string; params?: Record<string, unknown>; sessionId?: string }
/** How long after the owner's last click, key or scroll in a tab the Bot stays paused on it (the server's soft hold; the app's "You're driving" mark uses the same span). */
export const OWNER_HOLD_MS = 4000
/** Desktop -> server. `owner-input`: real input from the owner in a Bot's tab (never the Bot's own dispatches). `gone`: a Bot's last tab was closed by the owner, so its session is over. `revoked`: a tab handed to a Bot is no longer driven by it (taken back, closed, left the site, run ended). `hello`: this computer's name, sent once when the socket opens. `active`: the owner just used this computer (window focus or input), so new Bot tabs prefer it. */
export type RelayReply = { id: number; ok: true; result?: unknown } | { id: number; ok: false; error: string } | { ev: 'gone'; agentId: string } | { ev: 'revoked'; agentId: string; targetId: string; reason: string } | { ev: 'owner-input'; agentId: string; targetId: string } | { ev: 'hello'; name: string } | { ev: 'active' }

// ---- Preview addresses (shared by the server tool and desktop main) ----
export const PREVIEW_REFUSAL = 'Preview only opens servers on this Mac (localhost, *.localhost, 127.0.0.1 or [::1], over http or https). Open other sites in your browser.'
const PREVIEW_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
/** `app.localhost`, `a.b.localhost`: Chromium resolves every name under .localhost to loopback itself (no DNS), so it can never reach another machine. A bare ".localhost" or an empty label is not one. */
const LOCALHOST_SUB = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+localhost$/
/** http or https on a loopback host (localhost, *.localhost, 127.0.0.1, [::1]), any port, no credentials. Matched on the parsed hostname, so localhost.evil.com and 127.0.0.1.evil.com fail. */
export function isPreviewOrigin(raw: string): boolean {
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && (PREVIEW_HOSTS.has(u.hostname) || LOCALHOST_SUB.test(u.hostname)) && !u.username && !u.password
  } catch { return false }
}
/** The port a URL really uses (its scheme's default when it names none), so a check against the server's own port cannot be dodged by omitting it. */
export const urlPort = (u: URL): number => Number(u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? 443 : 80))
/**
 * host:port as a grant key. A scheme's default port is left off for http and ws only (`localhost`, as before) but spelled out for https and wss (`localhost:443`), so a grant for the service on port 80
 * never covers whatever listens on 443, and the other way round. The scheme itself is not part of the key: a grant is for the host and port.
 */
export const hostPortKey = (u: URL): string => (u.port || u.protocol === 'http:' || u.protocol === 'ws:' ? u.host : `${u.hostname}:${urlPort(u)}`)
export type PreviewUrl = { ok: true; url: string } | { ok: false; reason: string }
/** Typed or reported text to a previewable URL. Bare `localhost:3000`, `:3000` and `3000` get http://; 0.0.0.0 (what dev servers print) becomes 127.0.0.1. */
export function parsePreviewUrl(input: string): PreviewUrl {
  let s = input.trim()
  if (/^:?\d{2,5}$/.test(s)) s = `http://localhost:${s.replace(':', '')}`
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && /^((?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(s)) s = `http://${s}`
  try {
    const u = new URL(s)
    if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
    return isPreviewOrigin(u.href) ? { ok: true, url: u.href } : { ok: false, reason: PREVIEW_REFUSAL }
  } catch { return { ok: false, reason: PREVIEW_REFUSAL } }
}
/**
 * What a preview grant is keyed by: the host exactly as spelled, with its port (`localhost:3000`). `localhost`, `127.0.0.1` and `[::1]` are three keys on purpose: a different
 * service can listen on each, so a grant for one never covers another. Null for anything that is not a preview address.
 */
export const previewKey = (raw: string): string | null => { try { return isPreviewOrigin(raw) ? hostPortKey(new URL(raw)) : null } catch { return null } }
