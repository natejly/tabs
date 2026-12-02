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

/**
 * The policy the Library already applies to its html files (main/canvas.ts CANVAS_CSP: scripts, styles and fonts from three CDNs, no other network, no forms, no frames, no WebRTC),
 * plus this page's own origin ('self': the served folder) for scripts, styles, images, media, fonts and fetch. A page written by a Bot (maybe while it read an untrusted site) can then not send what it shows
 * anywhere: the same zero-exfiltration rule docx-preview and the Library's html viewer follow.
 */
export const PAGE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; form-action 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'"

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'application/xml; charset=utf-8', svg: 'image/svg+xml', map: 'application/json; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', wasm: 'application/wasm',
}
/** A served file's content type by extension; an unknown one is plain bytes (nosniff keeps the browser from guessing). */
export const typeOf = (name: string): string => TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'
/** Documents that run script need the policy header (html, and svg opened directly). */
export const needsCsp = (name: string): boolean => /\.(html?|svg)$/i.test(name)

/** The address a Bot or Claude Code is told for a file page (the chip, the page attachment): `file://<path>` or `library:<path>`. */
export const addressOfSource = (s: HtmlSource): string => (s.kind === 'path' ? `file://${s.path}` : s.kind === 'library' ? `library:${s.name}` : `attachment:${s.name}`)
/** The file itself, as the element payload names it: the real path, or the Library path. */
export const filePathOf = (s: HtmlSource): string => (s.kind === 'path' ? s.path : s.name)

/** What a pick on a file page puts in a Claude Code session's composer: the file, the selector and the element's HTML, so the session edits the right file. Page data is quoted, never run. */
export function codeContext(e: { selector: string; html: string; tag: string; name?: string }, file: string): string {
  const one = (s: string) => s.replace(/`/g, "'").replace(/\s+/g, ' ').trim()
  return `About this element on the page ${one(file)}:\nSelector: \`${one(e.selector)}\`\nElement:\n\`\`\`html\n${e.html.replace(/```/g, "'''")}\n\`\`\`\n`
}
