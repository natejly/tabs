import { useEffect, useRef, useState } from 'react'
import { Button } from '../../ui'
import { useViewActive } from '../../components/KeepAlive'
import { TERM_PAGE, singleFlight, takeChunk } from './termbuf'
import { isTermReport } from './termReport'
import { termClipboardKey, termNavKey, termPassesToApp, termPromptKey } from './termKeys'
import { findLinks, type TermHit } from './termLinks'
import { findInRows, pickMatch } from './termFind'
import { BROWSER_OSC, browserOscUrl } from '@boathouse/protocol/browsershim'
import { t } from '../../../../shared/i18n'

export interface TermPage { text: string; next: number; reset: boolean; source?: 'pty' | 'log' }

/** A starting terminal takes focus unless the owner already went back to typing elsewhere (the message box keeps it). */
const mayFocus = (el: HTMLElement | null): boolean => { const a = document.activeElement as HTMLElement | null; return !a || a === document.body || !!el?.contains(a) || !(a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) }

/** What the pane around a terminal (context menu, find bar, shortcuts) can ask of it. */
export interface TermHandle {
  selection(): { text: string; from: number; to: number } | null
  copy(): void
  paste(): Promise<void>
  selectAll(): void
  jumpStart(): void
  jumpLatest(): void
  focus(): void
  /** Search the scrollback: the match count and the shown one's index (-1 = none). `newest` starts a search, `keep` re-runs it after output. */
  find(q: string, mode: 'newest' | 'keep' | 'next' | 'prev'): { count: number; index: number }
  clearFind(): void
}

type Line = { translateToString(trim?: boolean): string; isWrapped: boolean }
type Xterm = { select(col: number, row: number, len: number): void; clearSelection(): void; selectAll(): void; scrollToBottom(): void; scrollToTop(): void; getSelectionPosition(): { start: { y: number }; end: { y: number } } | undefined; paste(s: string): void; input(d: string, user?: boolean): void; clear(): void; registerLinkProvider(p: { provideLinks(y: number, cb: (l: unknown[] | undefined) => void): void }): unknown; dispose(): void; reset(): void; write(data: string, cb?: () => void): void; scrollToLine(y: number): void; focus(): void; cols: number; rows: number; options: { disableStdin?: boolean; convertEol?: boolean; theme?: object; fontSize?: number; screenReaderMode?: boolean }; unicode: { activeVersion: string }; resize(cols: number, rows: number): void; hasSelection(): boolean; getSelection(): string; attachCustomKeyEventHandler(fn: (e: KeyboardEvent) => boolean): void; onData(fn: (d: string) => void): unknown; loadAddon(a: unknown): void; buffer: { active: { viewportY: number; baseY: number; length: number; type: string; getLine(i: number): Line | undefined } } }

/**
 * xterm over the session's pty: the websocket when `open` gives one, else the polled scrollback (`load`).
 * Read-only unless `onData` is given (then keystrokes go to it, or to the socket). `onResize` (when given) gets the fitted size.
 * Closing this view is the caller's job and does not stop the session.
 */
/** The nearest opaque background behind an element, as the browser computed it; undefined over glass. */
function solidBehind(el: HTMLElement | null): string | undefined {
  for (let e = el; e; e = e.parentElement) {
    const bg = getComputedStyle(e).backgroundColor
    if (/^rgb\(/.test(bg)) return bg
    if (!/, 0\)$|^transparent$/.test(bg)) return undefined
  }
  return undefined
}

export function TermView({ load, open, onData, onResize, surface, fontSize, screenReader, onReady, onLink, onOpenPage, onKey, onQuote }: { load: (after: number) => Promise<TermPage>; open?: () => Promise<WebSocket>; onData?: (data: string) => void; onResize?: (cols: number, rows: number) => void; /** The coding tab's look (T3's terminal panel): the raised `--surface` for a background and an ANSI palette that reads on the theme, light or dark, following a theme switch. */ surface?: boolean; /** Pixels (T3's 8 to 20). */ fontSize?: number; /** xterm's screen-reader mode: the visible rows, line and caret are announced. */ screenReader?: boolean; /** The pane's handle once the terminal exists (null when it is gone). */ onReady?: (h: TermHandle | null) => void; /** A click on a URL or file path in the output; `system` is set with ⌘/Ctrl held. Without it nothing is linked. */ onLink?: (hit: TermHit, system: boolean) => void; /** A page a command opened through the BROWSER shim (an OSC 7777 sequence, protocol/browsershim.ts): an http(s) address, never from replayed history. Without it the sequence is dropped. */ onOpenPage?: (url: string) => void; /** A key of the terminal manager (new, close, split, cycle, find): true = taken, the shell never sees it. */ onKey?: (e: KeyboardEvent) => boolean; /** Selected output can be added to the message box: a small button shows beside a selection. */ onQuote?: (text: string) => void }) {
  const [picked, setPicked] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const openRef = useRef(open)
  openRef.current = open
  const dataRef = useRef(onData)
  dataRef.current = onData
  const sizeRef = useRef(onResize)
  sizeRef.current = onResize
  const active = useRef(useViewActive()) // polling pauses while the view is kept alive but hidden
  active.current = useViewActive()
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const linkRef = useRef(onLink)
  linkRef.current = onLink
  const pageRef = useRef(onOpenPage)
  pageRef.current = onOpenPage
  const keyRef = useRef(onKey)
  keyRef.current = onKey
  const fitRef = useRef<() => void>()
  const termRef = useRef<Xterm>()
  useEffect(() => { const t = termRef.current; if (t && fontSize) { t.options.fontSize = fontSize; fitRef.current?.() } }, [fontSize])
  useEffect(() => { const t = termRef.current; if (t) t.options.screenReaderMode = !!screenReader }, [screenReader])
  useEffect(() => { const t = termRef.current; if (t) { t.options.disableStdin = !onData; if (onData && mayFocus(host.current)) t.focus() } }, [!!onData])
  useEffect(() => {
    const el = host.current
    if (!el) return
    let dead = false
    let term: Xterm | undefined
    let ws: WebSocket | undefined
    let size = ''
    let ro: ResizeObserver | undefined
    let mo: MutationObserver | undefined
    let debounce: ReturnType<typeof setTimeout> | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let raf = 0
    let after = 0
    let queue = ''
    let reset = false
    let writing = false
    let catchup = true // polling: the first pages (and any after a reset) are history; later ones are live
    let answers = true // several windows on one shell: only one answers its queries (the server says which)
    let watching = false // the server made this a read-only view
    let replaying = 0 // writes of history in flight: xterm's answers to the old queries in it are dropped, not sent to the live shell
    const pump = () => {
      if (dead || !term || writing) return
      const next = takeChunk(queue, reset)
      queue = next.rest
      reset = false
      if (next.reset) term.reset()
      if (!next.chunk) return
      const view = term.buffer.active
      const follow = view.viewportY >= view.baseY
      const y = view.viewportY
      writing = true
      const hist = catchup
      if (hist) replaying++
      term.write(next.chunk, () => {
        writing = false
        if (hist) { replaying--; if (!queue) catchup = false }
        if (dead || !term) return
        if (!follow) term.scrollToLine(y)
        if (queue) raf = requestAnimationFrame(pump)
      })
    }
    const report = (cols: number, rows: number) => {
      if (!sizeRef.current) return
      if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'resize', cols, rows }))
      else sizeRef.current(cols, rows)
    }
    const pull = singleFlight(async () => {
      try {
        let guard = 0
        let page: TermPage
        do {
          page = await loadRef.current(after)
          if (dead) return
          if (term) term.options.convertEol = page.source !== 'pty'
          if (page.reset) { reset = true; queue = ''; after = 0; catchup = true }
          queue += page.text
          after = page.next
        } while (page.text.length >= TERM_PAGE && ++guard < 8)
        if (!writing) pump()
      } catch { /* next tick */ }
    })
    const poll = () => { void pull(); timer = setInterval(() => { if (active.current) void pull() }, 400) }
    void (async () => {
      const [{ Terminal }, { FitAddon }, { Unicode11Addon }, { WebglAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/addon-unicode11'), import('@xterm/addon-webgl'), import('@xterm/xterm/css/xterm.css')])
      if (dead) return
      const css = getComputedStyle(document.documentElement)
      const pick = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
      const dark = {
        black: '#1e1e1e', red: '#f26d78', green: '#8fc77a', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#d4d4d4',
        brightBlack: '#6b7280', brightRed: '#ff8b94', brightGreen: '#a9de95', brightYellow: '#f5d68f', brightBlue: '#82c4ff', brightMagenta: '#da98ee', brightCyan: '#7bd0db', brightWhite: '#ffffff',
      }
      // Dark-on-light ANSI colours (GitHub light's) so `ls` blues and greens keep their contrast on a light surface.
      const light = {
        black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0550ae', magenta: '#8250df', cyan: '#1b7c83', white: '#57606a',
        brightBlack: '#6e7781', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#0969da', brightMagenta: '#8250df', brightCyan: '#3192aa', brightWhite: '#24292f',
      }
      const scope = (): HTMLElement => host.current?.closest<HTMLElement>('[data-theme]') ?? document.documentElement
      const themeOf = () => {
        // The colours of where it stands: a coding session has a theme scope of its own, so the root's surface would be a box inside it.
        const c = getComputedStyle(host.current ?? document.documentElement)
        const get = (name: string, fallback: string) => c.getPropertyValue(name).trim() || fallback
        const isLight = !!surface && scope().dataset.theme === 'light'
        return {
          background: (surface && solidBehind(host.current)) || get(surface ? '--surface' : '--bg', '#0e0f11'), foreground: get('--text', '#ececee'),
          cursor: get('--text', '#ececee'), selectionBackground: isLight ? '#b6d4fe' : '#3a4a6b', ...(isLight ? light : dark),
        }
      }

      const t = new Terminal({
        disableStdin: !dataRef.current, cursorBlink: !!dataRef.current, scrollback: 5000, allowProposedApi: true, ...(fontSize ? { fontSize } : {}), screenReaderMode: !!screenReader,
        fontFamily: pick('--term-mono', pick('--mono', 'ui-monospace, monospace')), // Settings > Appearance > Terminal font (applies to terminals opened after the change)
        theme: themeOf(),
      })
      if (surface) {
        mo = new MutationObserver(() => { t.options.theme = themeOf() })
        for (const el of new Set([document.documentElement, scope()])) mo.observe(el, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] })
      }
      const fitter = new FitAddon()
      t.loadAddon(fitter)
      t.loadAddon(new Unicode11Addon())
      t.unicode.activeVersion = '11'
      t.attachCustomKeyEventHandler((e) => {
        const mac = /Mac/.test(navigator.platform)
        // Keys the app owns bubble out untouched (xterm would send ^W to the shell and stop the event): the close key, Mod+J, and off the Mac the Shift/Alt chords (termKeys.ts).
        if (e.type === 'keydown' && keyRef.current?.(e)) { e.preventDefault(); e.stopPropagation(); return false }
        // Before the app's chords: in a terminal Ctrl+Shift+A selects the output, not "jump to the approval".
        const nav = e.type === 'keydown' ? termNavKey(e, mac) : null
        if (nav) { e.preventDefault(); e.stopPropagation(); if (nav === 'selectAll') t.selectAll(); else if (nav === 'start') t.scrollToTop(); else t.scrollToBottom(); return false }
        if (termPassesToApp(e, mac)) return false
        if (e.type !== 'keydown') return true
        const prompt = dataRef.current && t.buffer.active.type !== 'alternate' ? termPromptKey(e, mac) : null // at a shell prompt, not inside vim or a TUI
        if (prompt) { e.preventDefault(); t.input(prompt.send, true); if (prompt.clear) t.clear(); return false }
        // Off the Mac Ctrl+Shift+C/V are copy/paste, not the app's: stop them here so ⌃⇧C never starts a coding session.
        const clip = termClipboardKey(e, mac)
        if (clip) {
          e.stopPropagation()
          if (clip === 'copy') { e.preventDefault(); if (t.hasSelection()) void navigator.clipboard.writeText(t.getSelection()).catch(() => {}) }
          return false // paste: the browser's own paste event reaches xterm
        }
        if (!e.metaKey) return true
        if (e.key === 'c' && t.hasSelection()) { void navigator.clipboard.writeText(t.getSelection()).catch(() => {}); return false }
        return true
      })
      term = t as unknown as Xterm
      termRef.current = term
      let cur = -1
      let matches: ReturnType<typeof findInRows> = []
      readyRef.current?.({
        selection: () => { const p = t.getSelectionPosition(); const text = t.getSelection(); return p && text ? { text, from: p.start.y + 1, to: p.end.y + 1 } : null },
        copy: () => { if (t.hasSelection()) void navigator.clipboard.writeText(t.getSelection()).catch(() => {}) },
        paste: async () => { try { const x = await navigator.clipboard.readText(); if (x && dataRef.current) t.paste(x) } catch { /* no permission */ } },
        selectAll: () => t.selectAll(),
        jumpStart: () => t.scrollToTop(),
        jumpLatest: () => t.scrollToBottom(),
        focus: () => t.focus(),
        find: (q, mode) => {
          const b = t.buffer.active
          matches = findInRows(Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) ?? ''), q)
          cur = pickMatch(matches.length, cur, mode)
          const m = matches[cur]
          if (!m) { t.clearSelection(); return { count: 0, index: -1 } }
          t.select(m.col, m.row, m.len)
          if (mode !== 'keep') t.scrollToLine(Math.max(0, m.row - Math.floor(t.rows / 2)))
          return { count: matches.length, index: cur }
        },
        clearFind: () => { cur = -1; matches = []; t.clearSelection() },
      })
      t.onData((d) => {
        if (!dataRef.current || watching || ((replaying || !answers) && isTermReport(d))) return
        if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'in', d }))
        else dataRef.current(d)
      })
      t.parser.registerOscHandler(BROWSER_OSC, (d) => { const u = browserOscUrl(d); if (u && !replaying && !watching && answers) pageRef.current?.(u); return true })
      t.registerLinkProvider({ provideLinks: (y, cb) => cb(linksAt(t as unknown as Xterm, y, linkRef) as never) })
      t.open(el)
      try { // GPU renderer: the DOM one chokes on a TUI's full-screen redraws. Context loss or no WebGL falls back to DOM.
        const gl = new WebglAddon()
        gl.onContextLoss(() => gl.dispose())
        t.loadAddon(gl)
        requestAnimationFrame(() => { if (!dead) fit() }) // WebGL measures cells differently from the DOM renderer
      } catch { /* DOM renderer */ }
      el.addEventListener('mousedown', () => { if (dataRef.current) t.focus() })
      const fit = () => {
        if (!el.clientWidth || !el.clientHeight) return // hidden (display:none) or not laid out: fit would shrink and resize the pty
        try { fitter.fit() } catch { return }
        const key = `${t.cols}x${t.rows}`
        if (key !== size) { size = key; report(t.cols, t.rows) }
      }
      fitRef.current = fit
      fit()
      void document.fonts?.ready.then(() => { if (!dead) { t.options.fontFamily += ', monospace'; fit() } }) // cell size changes when the webfont lands; rows measured with the fallback font overflow the bottom
      ro = new ResizeObserver(() => { clearTimeout(debounce); debounce = setTimeout(fit, 100) })
      ro.observe(el)
      if (dataRef.current && mayFocus(el)) t.focus()
      let sock: WebSocket | undefined
      try { sock = await openRef.current?.() } catch { /* polling below */ }
      if (dead) { sock?.close(); return }
      if (!sock) return poll()
      ws = sock
      ws.onmessage = (ev) => {
        let m: { t?: string; d?: string; pty?: boolean; replay?: boolean; readOnly?: boolean; on?: boolean; cols?: number; rows?: number }
        try { m = JSON.parse(String(ev.data)) } catch { return }
        if (m.t === 'hello') { term!.options.convertEol = !m.pty; if (m.readOnly) { watching = true; term!.options.disableStdin = true } }
        else if (m.t === 'answers') answers = !!m.on
        else if (m.t === 'size' && m.cols && m.rows) { size = `${m.cols}x${m.rows}`; term!.resize(m.cols, m.rows) } // the grid every window of this shell can show
        else if (m.t === 'out' && m.d && m.replay) { replaying++; term!.write(m.d, () => { replaying-- }) }
        else if (m.t === 'out' && m.d) term!.write(m.d)
      }
      ws.onclose = () => { if (!dead && !timer) { term!.reset(); catchup = true; poll() } } // falls back to the scrollback, replayed from 0
      size = ''
      fit()
    })()
    return () => { dead = true; clearInterval(timer); clearTimeout(debounce); cancelAnimationFrame(raf); ro?.disconnect(); mo?.disconnect(); if (ws) { ws.onmessage = null; ws.onclose = null; ws.close() } term?.dispose(); termRef.current = undefined; fitRef.current = undefined; readyRef.current?.(null) }
  }, [])
  const div = <div ref={host} className={`code-term${surface ? ' surface' : ''}`} data-testid="code-term" role="log" aria-label={t('Session terminal')} onMouseUp={onQuote ? () => setPicked(termRef.current?.hasSelection() ? termRef.current.getSelection() : '') : undefined} onMouseDown={onQuote ? () => setPicked('') : undefined} />
  if (!onQuote) return div
  return <>{div}{picked.trim() && <Button size="sm" variant="secondary" className="tv-quote" icon="chat" onClick={() => { onQuote(picked); setPicked(''); termRef.current?.focus() }}>{t('Add to chat')}</Button>}</>
}

/** The links on the logical line (a wrapped line is one) that cross buffer row `y` (1-based). Offsets map to rows by the terminal's width: a wide character shifts them, which only moves the underline. */
function linksAt(t: Xterm & { cols: number }, y: number, linkRef: { current?: (h: TermHit, system: boolean) => void }): unknown[] {
  const b = t.buffer.active
  if (!linkRef.current) return []
  let top = y - 1
  while (top > 0 && b.getLine(top)?.isWrapped) top--
  let end = top
  while (b.getLine(end + 1)?.isWrapped) end++
  if (y - 1 < top || y - 1 > end) return []
  let text = ''
  for (let i = top; i <= end; i++) text += b.getLine(i)?.translateToString(i === end) ?? ''
  const pos = (off: number) => ({ x: (off % t.cols) + 1, y: top + Math.floor(off / t.cols) + 1 })
  return findLinks(text).map((hit) => ({ range: { start: pos(hit.start), end: pos(Math.max(hit.start, hit.end - 1)) }, text: hit.text, decorations: { underline: true, pointerCursor: true }, activate: (ev: MouseEvent) => linkRef.current?.(hit, ev.metaKey || ev.ctrlKey) }))
}
