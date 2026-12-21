import { execFile } from 'node:child_process'
import { jsonForScript } from '@boathouse/protocol/scriptjson'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const RENDER_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"

const META = `<meta http-equiv="Content-Security-Policy" content="${RENDER_CSP}">`
/** Puts the strict CSP before any other content, but after a leading doctype (which must stay first for standards mode). Defence in depth; the helper also blocks every non-data: load. */
export const withRenderCsp = (html: string): string => {
  const m = /^\s*<!doctype[^>]*>/i.exec(html)
  return m ? m[0] + META + html.slice(m[0].length) : META + html
}

export type Runner = (bin: string, args: string[], o: { input: string; timeout: number; env: NodeJS.ProcessEnv }) => Promise<void>
const exec: Runner = (bin, args, o) => new Promise((res, rej) => {
  const c = execFile(bin, args, { timeout: o.timeout, env: o.env, windowsHide: true }, (e) => (e ? rej(e) : res()))
  c.stdin?.end(o.input)
})

// Copy of tsxShell in desktop/src/main/canvas.ts (the server cannot import desktop); the kit is always inlined here.
/** The page a tsx canvas runs in: the compiled module as inert JSON, then the kit runtime inlined. */
export const tsxPage = (js: string, kit: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script id="cv-js" type="application/json">${jsonForScript(js)}</script><script>${kit.replace(/<\/script/gi, '<\\/script')}</script>`

/** The sandboxed WKWebView helper (no network, no profile), or undefined when absent / not macOS. */
export const renderBin = (): string | undefined => {
  const b = process.env.BOATHOUSE_RENDER_BIN
  return process.platform === 'darwin' && b && fs.existsSync(b) ? b : undefined
}

/** The canvas kit runtime source, read per call (a small cached file read); undefined when not configured. */
export function kitSource(): string | undefined {
  const p = process.env.BOATHOUSE_CANVAS_KIT
  try { return p ? fs.readFileSync(p, 'utf8') : undefined } catch { return undefined }
}

/** Renders a page to a PNG in the sandboxed helper; undefined when it is unavailable or fails. `run` is injectable for tests. */
export async function renderHtmlPng(html: string, o: { width: number; height: number; wait?: number; run?: Runner; bin?: string; timeout?: number }): Promise<Buffer | undefined> {
  const bin = o.bin ?? renderBin()
  if (!bin) return undefined
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-render-'))
  try {
    const out = path.join(dir, 'out.png')
    const env = { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir } // no inherited secrets
    await (o.run ?? exec)(bin, ['--width', String(o.width), '--height', String(o.height), '--out', out, ...(o.wait ? ['--wait', String(o.wait)] : [])], { input: withRenderCsp(html), timeout: o.timeout ?? 10_000, env })
    return fs.readFileSync(out)
  } catch { return undefined } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
