import { DEFAULT_MEETING_PREFS, type Meeting, type MeetingAssistKind, type MeetingPrefs, type MeetingSegment } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { firstLine, newOthers, newQuestions, parseSse, questionText, rateLimiter, shareNote } from '../../lib/overlay/feed'
import { Spinner } from '../../ui'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { ModelField } from '../ModelSelect'

interface Card { id: number; title: string; answer: string; sources: { title: string; fileId?: string }[]; model?: string; error?: string; streaming: boolean }
type AskBody = { kind: MeetingAssistKind; q?: string; segId?: string; image?: { mediaType: 'image/jpeg' | 'image/png'; data: string } }

const POLL_MS = 300, LIST_MS = 5000, RETRY_MS = 3000 // POLL_MS is the fallback poll; the segment stream normally makes it a no-op
const ow = () => window.desktop.meetings!.overlayWindow

/** The `#/overlay` window: live answers for the recording meeting. No App. Segments arrive over SSE; polls every 300 ms while visible when the stream is down. */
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
  const live = useRef(false) // an answer is streaming
  const limit = useRef(rateLimiter(8000)).current

  const ask = useCallback(async (body: AskBody, title: string) => {
    const m = mRef.current
    if (!m) return
    ctl.current?.abort()
    const c = ctl.current = new AbortController()
    const id = nextId.current++
    live.current = true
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
          if ('veto' in e) { setCards((cs) => cs.filter((x) => x.id !== id)); limit.release(); return } // not a question after all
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
    } finally { if (ctl.current === c) live.current = false }
  }, [limit])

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
    // Meetings are listed every 5 s. Segments come from the SSE stream; while it is down, every tick polls them. Paused while hidden.
    const seen = new Set<string>()
    const checked = new Set<string>() // lines already sent to the local indirect-question check
    let loadedFor = '', listAt = 0, busy = false
    let sc: AbortController | null = null, sFor = '', sLive = false, sTry = 0, latest: MeetingSegment[] | null = null
    const handle = (m: Meeting, segs: MeetingSegment[]) => {
      latest = segs
      if (mRef.current?.id !== m.id || document.visibilityState !== 'visible') return
      if (loadedFor !== m.id) { loadedFor = m.id; segs.forEach((s) => { seen.add(s.id); checked.add(s.id) }); return } // never answer old questions
      const fresh = newQuestions(segs, seen)
      fresh.forEach((s) => seen.add(s.id))
      const last = fresh[fresh.length - 1] // newest wins; ask() aborts the older stream anyway
      if (last && prefsRef.current.autoAnswer && limit()) void ask({ kind: 'question', q: questionText(segs, last), segId: last.id }, last.text)
      // Lines the regex missed ("walk me through the plan"): the local check decides. Skipped while an answer streams, so it can never abort a real one.
      const others = newOthers(segs, checked)
      others.forEach((s) => checked.add(s.id))
      if (prefsRef.current.questionCheck === 'off' || !prefsRef.current.autoAnswer || last || live.current) return
      for (const s of others) void api.meetingClassify(m.id, s.text).then((r) => {
        if (r.question && mRef.current?.id === m.id && !live.current && limit()) void ask({ kind: 'question', q: questionText(segs, s), segId: s.id }, s.text)
      }).catch(() => {})
    }
    const openStream = async (m: Meeting) => {
      sc?.abort()
      const c = sc = new AbortController()
      sFor = m.id; sTry = Date.now(); sLive = false
      try {
        const rd = (await api.meetingSegmentStream(m.id, c.signal)).body!.getReader(), dec = new TextDecoder()
        let buf = ''
        for (;;) {
          const { done, value } = await rd.read()
          if (done) break
          sLive = true
          const p = parseSse<MeetingSegment[]>(buf + dec.decode(value, { stream: true }))
          buf = p.rest
          for (const segs of p.events) handle(m, segs)
        }
      } catch { /* the poll takes over */ } finally { if (sc === c) { sc = null; sLive = false } }
    }
    const tick = async () => {
      if (document.visibilityState !== 'visible' || busy) return
      busy = true
      try {
        if (Date.now() - listAt >= LIST_MS) {
          listAt = Date.now()
          const m = (await api.meetings()).find((x) => x.state === 'recording') ?? null
          if (m?.id !== mRef.current?.id) {
            ctl.current?.abort(); sc?.abort(); sc = null; sLive = false; latest = null; seen.clear(); loadedFor = ''
            setCards([]); setMeeting(m); mRef.current = m
            if (m) { api.meetingPrefs().then(setPrefs).catch(() => {}); api.meetingClassify(m.id, 'warm up').catch(() => {}) } // the call also loads the local embedder
          }
        }
        const m = mRef.current
        if (!m) return
        if (!sc && Date.now() - sTry >= RETRY_MS) void openStream(m)
        if (sLive && sFor === m.id) return
        handle(m, await api.meetingSegments(m.id))
      } catch { /* offline: the next tick retries */ } finally { busy = false }
    }
    api.meetingPrefs().then(setPrefs).catch(() => {})
    void tick()
    const t = setInterval(() => void tick(), POLL_MS)
    const vis = () => { if (document.visibilityState === 'visible') { listAt = 0; const m = mRef.current; if (m && latest) handle(m, latest); void tick() } }
    document.addEventListener('visibilitychange', vis)
    return () => { dark.removeEventListener('change', theme); window.removeEventListener('keydown', esc); document.removeEventListener('visibilitychange', vis); clearInterval(t); off(); offSettings(); ctl.current?.abort(); sc?.abort() }
  }, [ask, screen, limit])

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
