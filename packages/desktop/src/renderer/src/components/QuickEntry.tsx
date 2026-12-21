import type { Agent } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { showHelp } from '../lib/helpme'
import { applyLook } from '../lib/appearance'
import { createDraftStore, cycleBot, quickKey } from '../lib/quickEntry'
import { scoped } from '../lib/workspace'
import { Avatar } from '../ui'
import { t } from '../../../shared/i18n'

const LAST = 'quick-last-bot'
const draft = createDraftStore()
// Keyed by server: read only after the connection is known (api.agents), never at mount.
const lastBot = () => { try { return localStorage.getItem(scoped(LAST)) ?? undefined } catch { return undefined } }

/** The `#/quick` window: one row, no App, no SSE. Enter sends and hides; ⌘Enter also opens the main window. */
export function QuickEntry() {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [down, setDown] = useState(false)
  const [botId, setBotId] = useState<string | undefined>()
  const [text, setText] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const textRef = useRef(text)
  textRef.current = text

  const load = useCallback(() => {
    api.agents().then((a) => { setAgents(a); setDown(false); setBotId((cur) => { const want = cur ?? lastBot(); return want && a.some((x) => x.id === want) ? want : a[0]?.id }) }).catch(() => setDown(true))
  }, [])
  useEffect(() => {
    // Follows the app's look (theme, accent, font); until Settings loads, main's cached look.
    const sync = () => { api.settings().then((l) => applyLook(l)).catch(() => {}) } // no look yet: main's cached one (prepaint) stays
    load(); sync()
    // The text survives a blur-hide only as a draft, and only for 60 s; it is never sent without Enter.
    const focus = () => { load(); sync(); setNote(null); setText(draft.restore()); area.current?.focus() }
    const blur = () => draft.save(textRef.current)
    const shown = () => { if (document.visibilityState === 'visible') sync() } // a window shown without focus still repaints the current theme
    document.addEventListener('visibilitychange', shown)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) void window.desktop.shortcuts.quickEntry.hide() }
    window.addEventListener('keydown', esc)
    area.current?.focus()
    return () => { document.removeEventListener('visibilitychange', shown); window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); window.removeEventListener('keydown', esc) }
  }, [load])

  // Window height follows the content (the row grows with the text; the note sits under it).
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const ro = new ResizeObserver(() => { void window.desktop.shortcuts.quickEntry.resize(el.getBoundingClientRect().height) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const bot = agents?.find((a) => a.id === botId)
  const pick = (id: string | undefined) => { setBotId(id); if (id) try { localStorage.setItem(scoped(LAST), id) } catch { /* private mode */ } }

  const send = async (openMain: boolean) => {
    const t = text.trim()
    if (!t || !bot) return
    const line = showHelp(t, { view: 'chat' })
    if (line) { setNote(line); setText(''); return }
    try {
      await api.sendPrompt(bot.id, t)
      pick(bot.id); setText(''); draft.clear()
      if (openMain) await window.desktop.shortcuts.quickEntry.openMain(bot.id)
      await window.desktop.shortcuts.quickEntry.hide()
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
          <label className="quick-bot" title={t('Bot (⌘↑ / ⌘↓)')}>
            {bot && <span aria-hidden style={{ display: 'inline-grid' }}><Avatar agent={bot} size={18} /></span>}
            <span className="quick-bot-name">{bot?.name ?? t('Bot')}</span>
            <svg aria-hidden width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <select aria-label={t('Bot')} value={botId ?? ''} onChange={(e) => { pick(e.target.value); area.current?.focus() }} disabled={!agents?.length}>
              {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <textarea ref={area} rows={1} aria-label={t('Message')} autoFocus value={text} placeholder={bot ? `Ask ${bot.name} anything` : t('Ask anything')}
            disabled={down} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <span className="quick-keys" aria-hidden><kbd className="kbd">↵</kbd><kbd className="kbd">esc</kbd></span>
        </div>
        {(down || note) && <div className={`hint quick-note${down ? ' error-text' : ''}`} role="status">{down ? t('Can\'t reach the Tabs server. Is the app running?') : note}</div>}
      </div>
    </div>
  )
}
