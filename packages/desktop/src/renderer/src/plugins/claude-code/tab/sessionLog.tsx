import { useEffect, useRef, useState } from 'react'
import type { TermPage } from '../../coding/TermView'
import { useViewActive } from '../../../components/KeepAlive'

export interface Seg { t: string; dim: boolean }

/** The event log's text for reading: "dim" (SGR 2) kept, every other escape dropped, so the plain-text view needs no terminal emulator. */
export function parseLog(text: string): Seg[] {
  const out: Seg[] = []
  let dim = false
  let at = 0
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)[A-Za-z]/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ t: text.slice(at, m.index), dim })
    if (m[0].endsWith('m')) { const ps = (m[1] ?? '').split(';'); dim = ps.includes('2') ? true : ps.some((x) => x === '' || x === '0' || x === '22') ? false : dim }
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ t: text.slice(at), dim })
  return out.map((s) => ({ ...s, t: s.t.replace(/\r\n?/g, '\n') }))
}

/** Which terminal a Terminal view shows: the shell the owner just started if it is listed, else the current one while it still exists, else the session's own. */
export function pickTerminal(session: string, ids: string[], want: string | undefined, current: string): string {
  if (want && ids.includes(want)) return want
  return current === session || ids.includes(current) ? current : session
}

/** One request to open on a given shell ("Run project script" starts it, then opens the Terminal view). Taken once. */
const wanted = new Map<string, string>()
export const wantShell = (sessionId: string, shellId: string): void => void wanted.set(sessionId, shellId)
export const peekShell = (sessionId: string): string | undefined => wanted.get(sessionId)
export const takeShell = (sessionId: string): void => void wanted.delete(sessionId)

/**
 * The session's event log as wrapped text: soft wraps at word boundaries (pre-wrap), and only a token longer than the line breaks anywhere.
 * xterm hard-wraps at its column count, which splits words ("Th/is"); that is right for a TUI and wrong for lines of prose.
 */
export function SessionLog({ load }: { load: (after: number) => Promise<TermPage> }) {
  const [text, setText] = useState('')
  const box = useRef<HTMLPreElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const viewActive = useViewActive()
  useEffect(() => {
    let dead = false
    let after = 0
    let busy = false
    const pull = async () => {
      if (busy) return
      busy = true
      try {
        const p = await loadRef.current(after)
        if (dead) return
        after = p.next
        if (p.reset) setText(p.text)
        else if (p.text) setText((t) => t + p.text)
      } catch { /* next tick */ } finally { busy = false }
    }
    void pull()
    const timer = viewActive ? setInterval(() => void pull(), 400) : undefined
    return () => { dead = true; clearInterval(timer) }
  }, [viewActive])
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight }, [text])
  return <pre ref={box} className="tv-log" data-testid="code-session-log">{parseLog(text).map((s, i) => (s.dim ? <span key={i} className="tv-dim">{s.t}</span> : s.t))}</pre>
}
