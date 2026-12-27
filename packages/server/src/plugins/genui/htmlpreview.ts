import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { THEMES } from '@boathouse/protocol'
import { withRenderCsp } from '../../uploads/sandboxRender.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { CdpEvent } from '../boathouse-browser/session.js'

export const MAX_HTML = 25 * 1024 * 1024, MAX_SHOT_H = 4000, MAX_LINES = 20
const WAIT_MS = 10_000

/** Console and page errors from the CDP events of one tab, as short lines; repeats are folded and the list is capped. */
export function consoleLines(events: CdpEvent[]): string[] {
  const out = new Map<string, number>()
  for (const e of events) {
    const p = (e.params ?? {}) as { type?: string; args?: { value?: unknown; description?: string }[]; exceptionDetails?: { text?: string; exception?: { description?: string } }; entry?: { level?: string; text?: string; url?: string } }
    let line = ''
    if (e.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) line = `${p.type}: ${(p.args ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ')}`
    else if (e.method === 'Runtime.exceptionThrown') line = `exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'unknown'}`
    else if (e.method === 'Log.entryAdded' && (p.entry?.level === 'error' || p.entry?.level === 'warning')) line = `${p.entry.level}: ${p.entry.text ?? ''}${p.entry.url ? ` (${p.entry.url})` : ''}`
    line = line.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (line) out.set(line, (out.get(line) ?? 0) + 1)
  }
  return [...out].slice(0, MAX_LINES).map(([l, n]) => (n > 1 ? `${l} (x${n})` : l))
}

export interface Rendered { png: string; height: number; lines: string[] }

// What a published page has that about:blank does not: `tabs.draft`, and no WebRTC (no policy or proxy covers its UDP).
const PRELUDE = '<script>window.tabs={draft(){}};for(const k of["RTCPeerConnection","webkitRTCPeerConnection"])Object.defineProperty(window,k,{value:undefined})</script>'
const afterDoctype = (html: string, add: string) => { const m = /^\s*<!doctype[^>]*>/i.exec(html); return m ? m[0] + add + html.slice(m[0].length) : add + html }
/** A page as the app serves it, for drawing off screen: the strict policy first, then the prelude. */
export const offlinePage = (html: string): string => withRenderCsp(html).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, (m) => m + PRELUDE)

// The same chart colours as the app (styles.css --gc-*).
const CHARTS = { light: '#1f66d1 #c2561a #17794a #7a4fd1 #c4357f #0f857f #8f6b00 #c23b36', dark: '#62a8ff #f08a4b #4cc38a #b48cff #f27fb5 #3fc7c0 #e5c03d #f2706b' }
/** The theme variables a published page gets from the app (its Light or Dark theme), with the card colour behind it. */
export function themeStyle(dark: boolean): string {
  const t = THEMES.find((x) => x.id === (dark ? 'dark' : 'light'))!.t
  const vars = { bg: t.surface, fg: t.text, mute: t.text2, line: t.border, accent: t.accent, soft: t.surface2, ...Object.fromEntries(CHARTS[dark ? 'dark' : 'light'].split(' ').map((c, i) => [`chart-${i + 1}`, c])) }
  return `<style>:root{color-scheme:${dark ? 'dark' : 'light'};${Object.entries(vars).map(([k, v]) => `--bh-${k}:${v}`).join(';')}}html{background:var(--bh-bg)}</style>`
}

/** Asked to quit first, so its helper processes stop writing in the profile before that is removed. */
async function quit(l: { cdp: { send(m: string): Promise<unknown> }; onExit(cb: () => void): void; close(): void }): Promise<void> {
  const gone = new Promise<void>((r) => l.onExit(() => r()))
  let timer: ReturnType<typeof setTimeout> | undefined
  l.cdp.send('Browser.close').catch(() => {})
  await Promise.race([gone, new Promise<void>((r) => { timer = setTimeout(r, 2000) })])
  clearTimeout(timer)
  l.close()
}

/** Render the page in a throwaway headless Chromium (own temp profile, every request refused) and look at it. */
export async function renderHtml(html: string, o: { width: number; dark: boolean; /** A fixed window and shot height (a thumbnail). */ height?: number; /** The window a page starts in: the shot's height is never less. */ viewport?: number; maxHeight?: number; scale?: number; /** ms after load for scripts that draw late. */ settle?: number; /** Give up (and close the browser) after this long. */ timeout?: number }): Promise<Rendered> {
  // Loaded here, not at the top: the browser plugin imports the tool registry, so a static import is circular.
  const [{ startGuardProxy }, { launcher }] = await Promise.all([import('../boathouse-browser/net.js'), import('../boathouse-browser/session.js')])
  const dir = mkdtempSync(join(tmpdir(), 'html-preview-'))
  const proxy = await startGuardProxy(true) // the published page reaches nothing, so its preview reaches nothing
  let l: Awaited<ReturnType<typeof launcher.launch>> | undefined
  let over = false, timer: ReturnType<typeof setTimeout> | undefined
  const work = async (): Promise<Rendered> => {
    l = await launcher.launch({ profile: dir, visible: false, proxyPort: proxy.port, offline: true })
    if (over) { l.close(); throw new Error('Timed out') } // launched after the caller gave up
    const events: CdpEvent[] = []
    const { targetId } = await l.cdp.send('Target.createTarget', { url: 'about:blank' }) as { targetId: string }
    const sid = ((await l.cdp.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string }).sessionId
    l.onEvent?.((e) => { if (e.sessionId === sid) events.push(e) })
    const send = (m: string, p?: object) => l!.cdp.send(m, p, sid)
    await Promise.all([send('Runtime.enable'), send('Log.enable'), send('Page.enable')])
    await send('Emulation.setDeviceMetricsOverride', { width: o.width, height: o.height ?? o.viewport ?? 800, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: o.dark ? 'dark' : 'light' }] })
    const { frameTree } = await send('Page.getFrameTree') as { frameTree: { frame: { id: string } } }
    await Promise.race([
      send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }),
      new Promise((_, no) => setTimeout(() => no(new Error('The page did not finish loading')), WAIT_MS)),
    ])
    // Settle: ready state, then a beat for scripts and images that draw late.
    for (let i = 0; i < 20; i++) {
      const r = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }) as { result?: { value?: string } }
      if (r.result?.value === 'complete') break
      await new Promise((r) => setTimeout(r, 250))
    }
    await new Promise((r) => setTimeout(r, o.settle ?? 400))
    const h = await send('Runtime.evaluate', { expression: 'Math.ceil(Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0))', returnByValue: true }) as { result?: { value?: number } }
    const height = Number(h.result?.value) || 0
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: o.width, height: o.height ?? Math.max(1, Math.min(height, o.maxHeight ?? MAX_SHOT_H)), scale: o.scale ?? 1 } }) as { data: string }
    return { png: shot.data, height, lines: consoleLines(events) }
  }
  try {
    const done = work()
    if (!o.timeout) return await done
    done.catch(() => {}) // closing the browser fails it after the race is over
    return await Promise.race([done, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Timed out')), o.timeout) })])
  } finally {
    over = true
    clearTimeout(timer)
    if (l) await quit(l)
    proxy.close()
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

export const htmlPreviewTool: ToolDef = {
  name: 'html_preview',
  readOnly: true,
  description: 'Check a self-contained HTML page (a chart, diagram or mockup) before you publish it: renders it in a headless browser and returns a PNG of it, its content height and any console errors. Fix what it shows, then publish with html_render. Network requests are blocked, and the --bh-* theme variables are set, as in the published page.',
  properties: { html: S('The full HTML document'), width: { type: 'number', description: 'Viewport width in px (320 to 1920, default 728)' }, theme: { type: 'string', enum: ['light', 'dark'], description: 'Colour scheme the page sees (default light)' } },
  required: ['html'],
  auditRedact: ['html'],
  summary: (i) => `Preview HTML (${String(i.html ?? '').length} chars)`,
  async run(i, c) {
    const html = str(i.html, 'html')
    if (Buffer.byteLength(html) > MAX_HTML) throw new Error(`The page is too large (max ${MAX_HTML / 1024 / 1024} MiB)`)
    const width = Math.min(1920, Math.max(320, Math.round(Number(i.width) || 728)))
    const dark = i.theme === 'dark'
    const r = await renderHtml(afterDoctype(html, themeStyle(dark) + PRELUDE), { width, dark })
    c.attach?.([{ mediaType: 'image/png', dataBase64: r.png }])
    return `Rendered at ${width}px wide. Content height ${r.height}px${r.height > MAX_SHOT_H ? ` (the image shows the first ${MAX_SHOT_H}px)` : ''}.\n${r.lines.length ? `Console:\n${r.lines.map((l) => `- ${l}`).join('\n')}` : 'No console errors or warnings.'}`
  },
}
