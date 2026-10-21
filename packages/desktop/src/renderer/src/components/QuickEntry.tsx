import type { Agent } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { insertAtCaret } from '../lib/micHint'
import { createDraftStore, cycleBot, quickKey } from '../lib/quickEntry'
import { vd } from '../lib/voiceApi'
import { MicButton } from './MicButton'

const LAST = 'quick-last-bot'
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
  const textRef = useRef(text)
  textRef.current = text

  const load = useCallback(() => {
    api.agents().then((a) => { setAgents(a); setDown(false); setBotId((cur) => (cur && a.some((x) => x.id === cur) ? cur : a[0]?.id)) }).catch(() => setDown(true))
  }, [])
  useEffect(() => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const theme = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light' }
    theme(); dark.addEventListener('change', theme)
    load()
    // The text survives a blur-hide only as a draft, and only for 60 s; it is never sent without Enter.
    const focus = () => { load(); setNote(null); setText(draft.restore()); area.current?.focus() }
    const blur = () => draft.save(textRef.current)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) void vd().quickEntry.hide() }
    window.addEventListener('keydown', esc)
    area.current?.focus()
    return () => { dark.removeEventListener('change', theme); window.removeEventListener('focus', focus); window.removeEventListener('blur', blur); window.removeEventListener('keydown', esc) }
  }, [load])

  const bot = agents?.find((a) => a.id === botId)
  const pick = (id: string | undefined) => { setBotId(id); if (id) try { localStorage.setItem(LAST, id) } catch { /* private mode */ } }

  const send = async (openMain: boolean) => {
    const t = text.trim()
    if (!t || !bot) return
    try {
      await api.sendPrompt(bot.id, t)
      pick(bot.id); setText(''); draft.clear()
      if (openMain) await vd().quickEntry.openMain(bot.id)
      await vd().quickEntry.hide()
    } catch (e) { setNote(errText(e)) }
  }
  const insert = (t: string) => {
    const el = area.current
    const r = insertAtCaret(textRef.current, el?.selectionStart ?? textRef.current.length, el?.selectionEnd ?? textRef.current.length, t)
    setText(r.value)
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.caret, r.caret) })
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
    <div className="quick">
      <select aria-label="Bot" value={botId ?? ''} onChange={(e) => pick(e.target.value)} disabled={!agents?.length}>
        {(agents ?? []).map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}
      </select>
      <textarea ref={area} rows={1} aria-label="Message" autoFocus value={text} placeholder={bot ? `Ask ${bot.name} anything` : 'Ask anything'}
        disabled={down} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
      <MicButton onText={insert} onNotice={setNote} disabled={down} />
      {(down || note) && <div className="hint quick-note error-text" role="status">{down ? "Can't reach the Boathouse server. Is the app running?" : note}</div>}
    </div>
  )
}
