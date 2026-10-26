// Same one-liner as packages/desktop/src/main/canvas.ts (separate tsconfig); keep both in sync.
export const canvasUrl = (id: string, version: number): string => `canvas://c/${id}/${version}`
export const fileUrl = (id: string, version: number): string => `canvas://f/${id}/${version}`
// Same strings as CANVAS_CSP / HEIGHT_SCRIPT in packages/desktop/src/main/canvas.ts (srcdoc previews and the embed host); keep in sync (test/mdexport.test.ts checks).
export const CANVAS_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'"
export const HEIGHT_SCRIPT =
  "<script>(()=>{const s=()=>parent.postMessage({t:'canvas-height',h:Math.ceil(document.documentElement.getBoundingClientRect().height)},'*');new ResizeObserver(s).observe(document.documentElement);s()})()</script>"
