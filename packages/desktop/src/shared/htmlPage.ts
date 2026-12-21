// HTML files shown as web pages (a `web` tab in file mode). Shared by main and the renderer; Electron-free so tests load it directly.
/** One in-memory session for every file page: not the owner's Browser session (no cookies, no logins) and not a Bot's. */
export const HTML_PARTITION = 'htmlpage'
export const HTML_SCHEME = 'tabspage'
/** What a file page is opened from: a folder on this computer (the file's own folder is served), or a Library file (served from the server by id, its folder in the Library). */
export type HtmlSource =
  | { kind: 'path'; path: string; /** The coding session the file belongs to: a pick goes to its composer. */ sessionId?: string }
  | { kind: 'library'; id: string; name: string }
  /** A chat attachment: only the page itself (it has no folder beside it). */
  | { kind: 'attachment'; id: string; name: string }

const URL_RE = /^tabspage:\/\/([a-f0-9]{32})(\/[^?#]*)?(?:[?#].*)?$/
/** Matched on the raw string, never via URL(), so nothing is normalised away. */
export const parsePageUrl = (url: string): { token: string; path: string } | null => { const m = URL_RE.exec(url); return m ? { token: m[1]!, path: m[2] ?? '/' } : null }
export const isPageUrl = (url: string): boolean => parsePageUrl(url) !== null
export const isHtmlFileName = (name: string): boolean => /\.html?$/i.test(name)
/** A file Finder can drop on the tab strip: a page, or a PDF Chromium's viewer shows (unverified in a webview). */
export const isDropPageName = (name: string): boolean => isHtmlFileName(name) || /\.pdf$/i.test(name)

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'application/xml; charset=utf-8', svg: 'image/svg+xml', map: 'application/json; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', wasm: 'application/wasm', pdf: 'application/pdf',
}
/** A served file's content type by extension; an unknown one is plain bytes (nosniff keeps the browser from guessing). */
export const typeOf = (name: string): string => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/** The address a Bot or Claude Code is told for a file page (the chip, the page attachment): `file://<path>` or `library:<path>`. */
export const addressOfSource = (s: HtmlSource): string => (s.kind === 'path' ? `file://${s.path}` : s.kind === 'library' ? `library:${s.name}` : `attachment:${s.name}`)
/** The file itself, as the element payload names it: the real path, or the Library path. */
export const filePathOf = (s: HtmlSource): string => (s.kind === 'path' ? s.path : s.name)

/** What a pick on a file page puts in a Claude Code session's composer: the file, the selector and the element's HTML, so the session edits the right file. Page data is quoted, never run. */
export function codeContext(e: { selector: string; html: string; tag: string; name?: string }, file: string): string {
  const one = (s: string) => s.replace(/`/g, "'").replace(/\s+/g, ' ').trim()
  return `About this element on the page ${one(file)}:\nSelector: \`${one(e.selector)}\`\nElement:\n\`\`\`html\n${e.html.replace(/```/g, "'''")}\n\`\`\`\n`
}

/**
 * The Content-Security-Policy every served file page carries. Default (`net` false): nothing leaves the page. Fetch, XHR, sockets, images, media, fonts, frames, workers, forms and a <base> all stay on the page's own
 * origin (`self`, which is only that file's folder or Library), `data:` and `blob:`; scripts and styles may be inline (a Bot-written page is usually one file). `net` true (the owner's "Allow internet for this page"):
 * the network block is lifted, and main serves that page from its own origin with no sibling files (htmlPages.ts), so it has nothing to send out.
 */
export const pageCsp = (net: boolean): string =>
  net
    ? "default-src 'self' http: https: ws: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'none'"
    : "default-src 'none'; script-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; style-src 'self' data: 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' data: blob:; frame-src 'self' data: blob:; worker-src 'self' blob:; child-src 'self' blob:; manifest-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"

/** The owner's per-page "Allow internet" answers are remembered by the SHA-256 of the page's bytes, so an edited page asks again. Newest last; the list is capped. */
export const NET_ALLOW_MAX = 500
export const isPageHash = (h: unknown): h is string => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)
export const withNetAllowed = (list: string[], hash: string, on: boolean): string[] => {
  const rest = list.filter((h) => h !== hash && isPageHash(h))
  return (on ? [...rest, hash] : rest).slice(-NET_ALLOW_MAX)
}

// ---- the decisions main/htmlPages.ts makes, kept pure so a test can pin them (a page with a sibling's bytes must have nowhere to send them) ----
/** What the session filter does with one request from a file page: `allow`, `cancel`, or `check` (the owner allowed the internet: still never the app, loopback or a LAN address, which main looks up). A page not allowed the internet (or from no known page) gets only tabspage:, data: and blob:. */
export function pageRequestVerdict(url: string, netAllowed: boolean, known: (token: string) => boolean): 'allow' | 'cancel' | 'check' {
  let u: URL
  try { u = new URL(url) } catch { return 'cancel' }
  if (u.protocol === `${HTML_SCHEME}:`) { const p = parsePageUrl(url); return p && known(p.token) ? 'allow' : 'cancel' }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return 'allow'
  if (!netAllowed) return 'cancel'
  return /^(https?|wss?):$/.test(u.protocol) ? 'check' : 'cancel'
}
/** A page the owner gave the internet is served as its entry file only, never a sibling. */
export const mayServe = (netPage: boolean, isEntry: boolean): boolean => !netPage || isEntry
/** The internet stays on only while the served page's bytes are the ones the owner allowed (a non-page file never changes it). */
export const stillNet = (netPage: boolean, isPage: boolean, hashAllowed: boolean): boolean => netPage && !(isPage && !hashAllowed)

/** The confirm shown before a file page opens a link in a Browser tab: the full address, so data a script put in it is plain to read. A very long one is refused (nothing readable could be confirmed). */
export const FILE_LINK_MAX = 500 // fits a small display's dialog whole: a longer address could hide its tail below the fold
export const fileLinkPrompt = (url: string): { message: string; detail: string } | null =>
  url.length > FILE_LINK_MAX ? null : { message: 'This page wants to open a link in a Browser tab', detail: url }

/** WebRTC bypasses both the CSP and webRequest (STUN/TURN over UDP or a name lookup): a file page the owner did not give the internet gets no UDP at all. */
export const pageWebRtcPolicy = (net: boolean): 'default_public_interface_only' | 'disable_non_proxied_udp' => (net ? 'default_public_interface_only' : 'disable_non_proxied_udp')

/**
 * Whether each file-page guest may use the internet right now. Fail closed: a guest is shut the moment any navigation starts (so a net-on page replaced by a net-off one never runs
 * with the network, even before the new page commits) and only opens again when a committed page's registration says so. A guest nothing is known about is shut.
 */
export class GuestNet {
  private on = new Map<number, boolean>()
  start(id: number): void { this.on.set(id, false) }
  commit(id: number, net: boolean): void { this.on.set(id, net) }
  allows(id: number | undefined): boolean { return id !== undefined && this.on.get(id) === true }
  drop(id: number): void { this.on.delete(id) }
  /** A navigation that started and never committed (204, blocked download, failed load): once loading has stopped the page on screen is still the old one, so its answer comes back. Only for a guest already known. */
  settle(id: number, net: boolean, loading: boolean): void { if (!loading && this.on.has(id)) this.on.set(id, net) }
}

/** After the owner cancels a file page's link prompt, that page may not ask again for this long. */
export const LINK_COOLDOWN_MS = 30_000
export const linkCooledDown = (cancelledAt: number | undefined, now: number): boolean => cancelledAt === undefined || now - cancelledAt >= LINK_COOLDOWN_MS
