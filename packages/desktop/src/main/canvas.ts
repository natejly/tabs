// Pure helpers for the canvas: scheme (no electron import: tests load this directly).
export const CANVAS_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'"

// tsx canvases: no CDNs, no network; the kit runtime comes from this scheme's fixed kit URL.
export const TSX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' canvas:; style-src 'unsafe-inline' canvas:; font-src canvas: data:; img-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'"
export const KIT_URL = 'canvas://kit/runtime.js'
export const isKitUrl = (url: string): boolean => url === KIT_URL

/** The page a tsx canvas runs in: the compiled module as inert JSON (`<` escaped so it can't close the tag), then the kit runtime (`kit` = its source, inlined for standalone exports). */
export const tsxShell = (js: string, kit?: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script id="cv-js" type="application/json">${JSON.stringify(js).replace(/</g, '\\u003c')}</script>${kit === undefined ? `<script src="${KIT_URL}"></script>` : `<script>${kit.replace(/<\/script/gi, '<\\/script')}</script>`}`

// Matched on the raw string, never via URL(), so nothing gets normalised ("..", queries, fragments all fail).
const RE = /^canvas:\/\/c\/([A-Za-z0-9_-]{1,64})\/([1-9][0-9]{0,8})$/

export function parseCanvasUrl(url: string): { id: string; version: number } | null {
  const m = RE.exec(url)
  return m ? { id: m[1]!, version: Number(m[2]) } : null
}

// Bot library .html files render through the same sandbox: canvas://f/<fileId>/<version>.
const FILE_RE = /^canvas:\/\/f\/([A-Za-z0-9_-]{1,64})\/([1-9][0-9]{0,8})$/

export function parseFileUrl(url: string): { id: string; version: number } | null {
  const m = FILE_RE.exec(url)
  return m ? { id: m[1]!, version: Number(m[2]) } : null
}
export const fileUrl = (id: string, version: number): string => `canvas://f/${id}/${version}`

// The renderer needs the same one-liner (separate tsconfig); keep both in sync.
export const canvasUrl = (id: string, version: number): string => `canvas://c/${id}/${version}`

// Appended to served canvas pages so an embed host (a markdown doc) can size the frame, plus point mode; one source shared with the renderer.
export { HEIGHT_SCRIPT } from '../shared/canvasFrame'

// CSP connect-src does not cover WebRTC, so canvas scripts could exfiltrate over RTCPeerConnection/data channels: replace them before any page script runs.
export const RTC_STUB =
  "<script>(()=>{const n=()=>{throw new DOMException('WebRTC is disabled','NotAllowedError')};for(const k of['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel'])Object.defineProperty(window,k,{value:function(){n()},writable:false,configurable:false})})()</script>"
/** Puts RTC_STUB first in the page but after a leading doctype, which must stay first for standards mode. */
export const withRtcStub = (html: string): string => {
  const m = /^\s*<!doctype[^>]*>/i.exec(html)
  return m ? m[0] + RTC_STUB + html.slice(m[0].length) : RTC_STUB + html
}
