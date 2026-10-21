// Pure helpers for the canvas: scheme (no electron import: tests load this directly).
export const CANVAS_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'"

// Matched on the raw string, never via URL(), so nothing gets normalised ("..", queries, fragments all fail).
const RE = /^canvas:\/\/c\/([A-Za-z0-9_-]{1,64})\/([1-9][0-9]{0,8})$/

export function parseCanvasUrl(url: string): { id: string; version: number } | null {
  const m = RE.exec(url)
  return m ? { id: m[1]!, version: Number(m[2]) } : null
}

// The renderer needs the same one-liner (separate tsconfig); keep both in sync.
export const canvasUrl = (id: string, version: number): string => `canvas://c/${id}/${version}`
