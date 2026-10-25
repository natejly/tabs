import { useEffect, useRef } from 'react'
import { TERM_PAGE, takeChunk } from '../../lib/code/termbuf'

export interface TermPage { text: string; next: number; reset: boolean; source?: 'pty' | 'log' }

type Xterm = { dispose(): void; reset(): void; write(data: string, cb?: () => void): void; scrollToLine(y: number): void; focus(): void; cols: number; rows: number; options: { disableStdin?: boolean; convertEol?: boolean }; onData(fn: (d: string) => void): unknown; loadAddon(a: unknown): void; buffer: { active: { viewportY: number; baseY: number } } }

/**
 * xterm over the session's pty: the websocket when `open` gives one, else the polled scrollback (`load`).
 * Read-only unless `onData` is given (then keystrokes go to it, or to the socket). `onResize` (when given) gets the fitted size.
 * Closing this view is the caller's job and does not stop the session.
 */
export function TermView({ load, open, onData, onResize }: { load: (after: number) => Promise<TermPage>; open?: () => Promise<WebSocket>; onData?: (data: string) => void; onResize?: (cols: number, rows: number) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const openRef = useRef(open)
  openRef.current = open
  const dataRef = useRef(onData)
  dataRef.current = onData
  const sizeRef = useRef(onResize)
  sizeRef.current = onResize
  const termRef = useRef<Xterm>()
  useEffect(() => { const t = termRef.current; if (t) { t.options.disableStdin = !onData; if (onData) t.focus() } }, [!!onData])
  useEffect(() => {
    const el = host.current
    if (!el) return
    let dead = false
    let term: Xterm | undefined
    let ws: WebSocket | undefined
    let size = ''
    let ro: ResizeObserver | undefined
    let debounce: ReturnType<typeof setTimeout> | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let raf = 0
    let after = 0
    let queue = ''
    let reset = false
    let writing = false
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
      term.write(next.chunk, () => {
        writing = false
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
    const pull = async () => {
      try {
        let guard = 0
        let page: TermPage
        do {
          page = await loadRef.current(after)
          if (dead) return
          if (term) term.options.convertEol = page.source !== 'pty'
          if (page.reset) { reset = true; queue = ''; after = 0 }
          queue += page.text
          after = page.next
        } while (page.text.length >= TERM_PAGE && ++guard < 8)
        if (!writing) pump()
      } catch { /* next tick */ }
    }
    const poll = () => { void pull(); timer = setInterval(() => void pull(), 400) }
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css')])
      if (dead) return
      const css = getComputedStyle(document.documentElement)
      const pick = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
      const t = new Terminal({
        disableStdin: !dataRef.current, cursorBlink: !!dataRef.current, scrollback: 5000,
        fontFamily: pick('--mono', 'ui-monospace, monospace'),
        theme: {
          background: pick('--bg', '#0e0f11'), foreground: pick('--text', '#ececee'),
          cursor: pick('--text', '#ececee'), selectionBackground: pick('--surface-2', '#1c1e22'),
        },
      })
      const fitter = new FitAddon()
      t.loadAddon(fitter)
      term = t as unknown as Xterm
      termRef.current = term
      t.onData((d) => {
        if (!dataRef.current) return
        if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'in', d }))
        else dataRef.current(d)
      })
      t.open(el)
      const fit = () => {
        try { fitter.fit() } catch { return }
        const key = `${t.cols}x${t.rows}`
        if (key !== size) { size = key; report(t.cols, t.rows) }
      }
      fit()
      ro = new ResizeObserver(() => { clearTimeout(debounce); debounce = setTimeout(fit, 100) })
      ro.observe(el)
      if (dataRef.current) t.focus()
      let sock: WebSocket | undefined
      try { sock = await openRef.current?.() } catch { /* polling below */ }
      if (dead) { sock?.close(); return }
      if (!sock) return poll()
      ws = sock
      ws.onmessage = (ev) => {
        let m: { t?: string; d?: string; pty?: boolean }
        try { m = JSON.parse(String(ev.data)) } catch { return }
        if (m.t === 'hello') term!.options.convertEol = !m.pty
        else if (m.t === 'out' && m.d) term!.write(m.d)
      }
      ws.onclose = () => { if (!dead && !timer) { term!.reset(); poll() } } // falls back to the scrollback, replayed from 0
      size = ''
      fit()
    })()
    return () => { dead = true; clearInterval(timer); clearTimeout(debounce); cancelAnimationFrame(raf); ro?.disconnect(); ws?.close(); term?.dispose(); termRef.current = undefined }
  }, [])
  return <div ref={host} className="code-term" data-testid="code-term" role="log" aria-label="Session terminal" />
}
