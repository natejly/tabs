import type { Agent, Settings } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { showHelp } from '../lib/helpme'
import { appearanceVars, loadLook, themeAttrs } from '../lib/appearance'
import { createDraftStore, cycleBot, quickKey } from '../lib/quickEntry'
import { vd } from '../lib/voiceApi'

const LAST = 'quick-last-bot'
let applied: string[] = []
const draft = createDraftStore()
const lastBot = () => { try { return localStorage.getItem(LAST) ?? undefined } catch { return undefined } }

/** The `#/quick` window: one row, no App, no SSE. Enter sends and hides; ⌘Enter also opens the main window. */
export function QuickEntry() {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [down, setDown] = useState(false)
  const [botId, setBotId] = useState<string | undefined>(lastBot)
  const [text, setText] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const textRef = useRef(text)
  textRef.current = text

  const load = useCallback(() => {
    api.agents().then((a) => { setAgents(a); setDown(false); setBotId((cur) => (cur && a.some((x) => x.id === cur) ? cur : a[0]?.id)) }).catch(() => setDown(true))
  }, [])
  useEffect(() => {
    // Follows the app's look (theme incl. cream, accent, font); until Settings loads, prefers-color-scheme (main points it at the app theme).
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const root = document.documentElement
    let look: Settings | null = null
    const theme = () => {
      const t = themeAttrs(look?.theme ?? 'system', dark.matches)
      root.dataset.theme = t.theme
      if (t.tone) root.dataset.tone = t.tone; else delete root.dataset.tone
      const vars = look ? appearanceVars(look, t.theme === 'dark') : {}
      if (look) loadLook(look)
      for (const k of applied) if (!(k in vars)) root.style.removeProperty(k)
      for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
      applied = Object.keys(vars)
    }
    const sync = () => { api.settings().then((l) => { look = l; theme() }).catch(() => {}) }
    theme(); dark.addEventListener('change', theme)
    load(); sync()
    // The text survives a blur-hide only as a draft, and only for 60 s; it is never sent without Enter.
    const focus = () => { load(); sync(); setNote(null); setText(draft.restore()); area.current?.focus() }
    const blur = () => draft.save(textRef.current)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) void vd().quickEntry.hide() }
    window.addEventListener('keydown', esc)
    area.current?.focus()
    return () => { dark.removeEventListener('change', theme); window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); window.removeEventListener('keydown', esc) }
  }, [load])

  // Window height follows the content (the row grows with the text; the note sits under it).
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const ro = new ResizeObserver(() => { void vd().quickEntry.resize(el.getBoundingClientRect().height) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const bot = agents?.find((a) => a.id === botId)
  const pick = (id: string | undefined) => { setBotId(id); if (id) try { localStorage.setItem(LAST, id) } catch { /* private mode */ } }

  const send = async (openMain: boolean) => {
    const t = text.trim()
    if (!t || !bot) return
    const line = showHelp(t, { view: 'chat' })
    if (line) { setNote(line); setText(''); return }
    try {
      await api.sendPrompt(bot.id, t)
      pick(bot.id); setText(''); draft.clear()
      if (openMain) await vd().quickEntry.openMain(bot.id)
      await vd().quickEntry.hide()
    } catch (e) { setNote(errText(e)) }
  }
  const key = (e: React.KeyboardEvent) => {
    const k = quickKey({ key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing })
    if (k === 'none' || k === 'newline') return
    e.preventDefault()
    if (k === 'send') void send(false)
    else if (k === 'send-open-main') void send(true)
    else pick(cycleBot((agents ?? []).map((a) => a.id), botId, k === 'cycle-next' ? 1 : -1))
  }

  return (
    <div className="quick" ref={frame}>
      <div className="quick-card">
        <div className="quick-row">
          <label className="quick-bot" title="Bot (⌘↑ / ⌘↓)">
            <span aria-hidden>{bot?.emoji}</span>
            <span className="quick-bot-name">{bot?.name ?? 'Bot'}</span>
            <svg aria-hidden width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <select aria-label="Bot" value={botId ?? ''} onChange={(e) => { pick(e.target.value); area.current?.focus() }} disabled={!agents?.length}>
              {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}
            </select>
          </label>
          <textarea ref={area} rows={1} aria-label="Message" autoFocus value={text} placeholder={bot ? `Ask ${bot.name} anything` : 'Ask anything'}
            disabled={down} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <span className="quick-keys" aria-hidden><kbd className="kbd">↵</kbd><kbd className="kbd">esc</kbd></span>
        </div>
        {(down || note) && <div className={`hint quick-note${down ? ' error-text' : ''}`} role="status">{down ? "Can't reach the Boathouse server. Is the app running?" : note}</div>}
      </div>
    </div>
  )
}
