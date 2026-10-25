import { useEffect, useRef } from 'react'
import { TERM_PAGE, takeChunk } from '../../lib/code/termbuf'

export interface TermPage { text: string; next: number; reset: boolean }

type Xterm = { dispose(): void; reset(): void; write(data: string, cb?: () => void): void; resize(cols: number, rows: number): void; scrollToLine(y: number): void; focus(): void; options: { disableStdin?: boolean }; onData(fn: (d: string) => void): unknown; buffer: { active: { viewportY: number; baseY: number } } }

/**
 * xterm over a polled scrollback. Writes are one frame at a time and scrollback is capped.
 * Read-only unless `onData` is given (then keystrokes go to it; the caller owns "Take control"). `onResize` reports the fitted size.
 * Closing this view is the caller's job and does not stop the session.
 */
export function TermView({ load, onData, onResize }: { load: (after: number) => Promise<TermPage>; onData?: (data: string) => void; onResize?: (cols: number, rows: number) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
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
    let size = ''
    let ro: ResizeObserver | undefined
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
    const fit = () => {
      if (!term) return
      const cols = Math.max(2, Math.min(500, Math.floor(el.clientWidth / 8)))
      const rows = Math.max(2, Math.min(200, Math.floor(el.clientHeight / 18)))
      term.resize(cols, rows)
      if (`${cols}x${rows}` !== size) { size = `${cols}x${rows}`; sizeRef.current?.(cols, rows) }
    }
    void (async () => {
      const [{ Terminal }] = await Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css')])
      if (dead) return
      const css = getComputedStyle(document.documentElement)
      const pick = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
      const t = new Terminal({
        disableStdin: !dataRef.current, cursorBlink: !!dataRef.current, scrollback: 2000, convertEol: true,
        fontFamily: pick('--mono', 'ui-monospace, monospace'),
        theme: {
          background: pick('--bg', '#0e0f11'), foreground: pick('--text', '#ececee'),
          cursor: pick('--text', '#ececee'), selectionBackground: pick('--surface-2', '#1c1e22'),
        },
      })
      term = t
      termRef.current = t as unknown as Xterm
      t.onData((d) => dataRef.current?.(d))
      t.open(el)
      fit()
      ro = new ResizeObserver(fit)
      ro.observe(el)
      const pull = async () => {
        try {
          let guard = 0
          let page: TermPage
          do {
            page = await loadRef.current(after)
            if (dead) return
            if (page.reset) { reset = true; queue = ''; after = 0 }
            queue += page.text
            after = page.next
          } while (page.text.length >= TERM_PAGE && ++guard < 8)
          if (!writing) pump()
        } catch { /* next tick */ }
      }
      void pull()
      timer = setInterval(() => void pull(), 400)
    })()
    return () => { dead = true; clearInterval(timer); cancelAnimationFrame(raf); ro?.disconnect(); term?.dispose(); termRef.current = undefined }
  }, [])
  return <div ref={host} className="code-term" data-testid="code-term" role="log" aria-label="Session terminal" />
}
