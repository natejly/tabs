import { DEFAULT_MEETING_PREFS, type Meeting, type MeetingAssistKind, type MeetingPrefs, type MeetingSegment } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { firstLine, newQuestions, parseSse, questionText, rateLimiter, shareNote } from '../../lib/overlay/feed'
import { Spinner } from '../../ui'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { ModelField } from '../ModelSelect'

interface Card { id: number; title: string; answer: string; sources: { title: string; fileId?: string }[]; model?: string; error?: string; streaming: boolean }
type AskBody = { kind: MeetingAssistKind; q?: string; image?: { mediaType: 'image/jpeg' | 'image/png'; data: string } }

const POLL_MS = 1500, LIST_MS = 5000
const ow = () => window.desktop.meetings!.overlayWindow

/** The `#/overlay` window: live answers for the recording meeting. No App, no SSE; polls while visible. */
export function Overlay() {
  const [meeting, setMeeting] = useState<Meeting | null>(null)
  const [prefs, setPrefs] = useState<MeetingPrefs>(DEFAULT_MEETING_PREFS)
  const [cards, setCards] = useState<Card[]>([])
  const [compact, setCompact] = useState(false)
  const [screenErr, setScreenErr] = useState<{ message: string; denied: boolean } | null>(null)
  const [q, setQ] = useState('')
  const [hidden, setHidden] = useState(false)
  const mRef = useRef<Meeting | null>(null)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const ctl = useRef<AbortController | null>(null)
  const nextId = useRef(0)

  const ask = useCallback(async (body: AskBody, title: string) => {
    const m = mRef.current
    if (!m) return
    ctl.current?.abort()
    const c = ctl.current = new AbortController()
    const id = nextId.current++
    const patch = (f: (x: Card) => Partial<Card>) => setCards((cs) => cs.map((x) => (x.id === id ? { ...x, ...f(x) } : x)))
    setCards((cs) => [{ id, title, answer: '', sources: [], streaming: true }, ...cs].slice(0, 10))
    try {
      const res = await api.meetingAssist(m.id, body, c.signal)
      const rd = res.body!.getReader(), dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await rd.read()
        if (done) break
        const p = parseSse(buf + dec.decode(value, { stream: true }))
        buf = p.rest
        for (const e of p.events) {
          if ('t' in e) patch((x) => ({ answer: x.answer + e.t }))
          else if ('sources' in e) patch(() => ({ sources: e.sources }))
          else if ('error' in e) patch(() => ({ error: e.error }))
          else patch(() => ({ model: e.model }))
        }
      }
      patch(() => ({ streaming: false }))
    } catch (e) {
      if (!c.signal.aborted) patch(() => ({ error: errText(e), streaming: false }))
      else patch(() => ({ streaming: false })) // replaced by a newer question
    }
  }, [])

  const screen = useCallback(() => {
    setScreenErr(null)
    void ow().captureScreen().then((r) => {
      if (r.ok) void ask({ kind: 'screen', image: r.image }, 'About my screen')
      else setScreenErr({ message: r.message, denied: r.reason === 'denied' })
    })
  }, [ask])

  useEffect(() => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const theme = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light' }
    theme(); dark.addEventListener('change', theme)
    document.body.style.background = 'transparent' // the window is transparent; .ov paints the glass
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) void ow().hide() }
    window.addEventListener('keydown', esc)
    ow().getSettings().then((s) => setHidden(s.hideFromShare)).catch(() => {})
    const offSettings = ow().onSettings((s) => setHidden(s.hideFromShare))
    const off = ow().onCommand((cmd) => {
      if (cmd === 'say') void ask({ kind: 'say' }, 'What should I say')
      else screen()
    })
    // Polling: meetings every 5 s, segments every 1.5 s while recording; paused while the window is hidden.
    const seen = new Set<string>()
    const limit = rateLimiter(8000)
    let loadedFor = '', listAt = 0, busy = false
    const tick = async () => {
      if (document.visibilityState !== 'visible' || busy) return
      busy = true
      try {
        if (Date.now() - listAt >= LIST_MS) {
          listAt = Date.now()
          const m = (await api.meetings()).find((x) => x.state === 'recording') ?? null
          if (m?.id !== mRef.current?.id) {
            ctl.current?.abort(); seen.clear(); loadedFor = ''
            setCards([]); setMeeting(m); mRef.current = m
            if (m) api.meetingPrefs().then(setPrefs).catch(() => {})
          }
        }
        const m = mRef.current
        if (!m) return
        const segs: MeetingSegment[] = await api.meetingSegments(m.id)
        if (mRef.current?.id !== m.id) return
        if (loadedFor !== m.id) { loadedFor = m.id; segs.forEach((s) => seen.add(s.id)); return } // never answer old questions
        const fresh = newQuestions(segs, seen)
        fresh.forEach((s) => seen.add(s.id))
        const last = fresh[fresh.length - 1] // newest wins; ask() aborts the older stream anyway
        if (last && prefsRef.current.autoAnswer && limit()) void ask({ kind: 'question', q: questionText(segs, last) }, last.text)
      } catch { /* offline: the next tick retries */ } finally { busy = false }
    }
    api.meetingPrefs().then(setPrefs).catch(() => {})
    void tick()
    const t = setInterval(() => void tick(), POLL_MS)
    const vis = () => { if (document.visibilityState === 'visible') { listAt = 0; void tick() } }
    document.addEventListener('visibilitychange', vis)
    return () => { dark.removeEventListener('change', theme); window.removeEventListener('keydown', esc); document.removeEventListener('visibilitychange', vis); clearInterval(t); off(); offSettings(); ctl.current?.abort() }
  }, [ask, screen])

  const toggleCompact = async () => {
    const on = !compact
    if (on) { setCompact(true); await ow().setCompact(true) } else { await ow().setCompact(false); setCompact(false) } // grow the window first, shrink it last
  }
  const submit = () => {
    const t = q.trim()
    if (t) { void ask({ kind: 'question', q: t }, t); setQ('') }
  }

  const [newest, ...older] = cards
  return (
    <div className="ov">
      <div className="ov-head">
        <b>Boathouse</b>
        <span className="ov-title">{meeting?.title}</span>
        <button className="btn sm ghost" aria-label={compact ? 'Expand' : 'Compact'} onClick={() => void toggleCompact()}><Icon name="chevron" size={14} /></button>
        <button className="btn sm ghost" aria-label="Hide" onClick={() => void ow().hide()}><Icon name="x" size={14} /></button>
      </div>
      {compact ? (
        <div className="ov-line">{newest ? (newest.answer ? firstLine(newest.answer) : newest.error ?? '...') : meeting ? 'Listening' : 'No meeting'}</div>
      ) : !meeting ? (
        <div className="ov-cards">
          <p className="hint">Start a meeting in Boathouse to get live help.</p>
          <button className="btn sm" onClick={() => void ow().openMain()}>Open Boathouse</button>
        </div>
      ) : (
        <>
          <div className="ov-cards">
            {screenErr && (
              <p className="error-text">{screenErr.message} {screenErr.denied && <button className="btn sm" onClick={() => void ow().openScreenSettings()}>Open Settings</button>}</p>
            )}
            {!newest && !screenErr && <p className="hint">Listening. Questions you hear get an answer here.</p>}
            {newest && <CardView c={newest} />}
            {older.length > 0 && (
              <details className="ov-history">
                <summary>History ({older.length})</summary>
                {older.map((c) => <CardView key={c.id} c={c} />)}
              </details>
            )}
          </div>
          <div className="ov-ask">
            <input aria-label="Ask" placeholder="Ask anything" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit() }} />
            <button className="btn sm" onClick={() => void ask({ kind: 'say' }, 'What should I say')}>What should I say</button>
            <button className="btn sm" onClick={screen}>My screen</button>
            <ModelField value={prefs.assistModel} none="Fastest" label="Answer model" onChange={(v) => { setPrefs((p) => ({ ...p, assistModel: v })); void api.setMeetingPrefs({ assistModel: v }).catch(() => {}) }} />
          </div>
        </>
      )}
      <div className="ov-foot hint">{shareNote(hidden)}</div>
    </div>
  )
}

function CardView({ c }: { c: Card }) {
  return (
    <div className="ov-card">
      <b>{c.title}</b>
      {c.streaming && !c.answer && <Spinner label="Answering" />}
      <Markdown text={c.answer} streaming={c.streaming} />
      {c.sources.length > 0 && <div className="hint">From: {c.sources.map((s) => s.title).join(', ')}</div>}
      {c.error && <div className="error-text">{c.error}</div>}
    </div>
  )
}
