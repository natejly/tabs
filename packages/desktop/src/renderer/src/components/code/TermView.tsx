import { useEffect, useRef } from 'react'
import { TERM_PAGE, takeChunk } from '../../lib/code/termbuf'

export interface TermPage { text: string; next: number; reset: boolean }

/**
 * Read-only xterm. Writes are one frame at a time and scrollback is capped.
 * No onData: keystrokes are not sent. Closing this view is the caller's job and does not stop the session.
 */
export function TermView({ load }: { load: (after: number) => Promise<TermPage> }) {
  const host = useRef<HTMLDivElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    const el = host.current
    if (!el) return
    let dead = false
    let term: { dispose(): void; reset(): void; write(data: string, cb?: () => void): void; resize(cols: number, rows: number): void; scrollToLine(y: number): void; buffer: { active: { viewportY: number; baseY: number } } } | undefined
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
    }
    void (async () => {
      const [{ Terminal }] = await Promise.all([import('@xterm/xterm'), import('@xterm/xterm/css/xterm.css')])
      if (dead) return
      const css = getComputedStyle(document.documentElement)
      const pick = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
      const t = new Terminal({
        disableStdin: true, cursorBlink: false, scrollback: 2000, convertEol: true,
        fontFamily: pick('--mono', 'ui-monospace, monospace'),
        theme: {
          background: pick('--bg', '#0e0f11'), foreground: pick('--text', '#ececee'),
          cursor: pick('--text', '#ececee'), selectionBackground: pick('--surface-2', '#1c1e22'),
        },
      })
      term = t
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
    return () => { dead = true; clearInterval(timer); cancelAnimationFrame(raf); ro?.disconnect(); term?.dispose() }
  }, [])
  return <div ref={host} className="code-term" data-testid="code-term" role="log" aria-label="Session terminal" />
}
