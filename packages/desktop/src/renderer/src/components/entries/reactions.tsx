import { REACTION_EMOJI, type Entry, type Reaction, type ReactionEmoji } from '@boathouse/protocol'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api'
import { emit, reportChatError } from '../../lib/bus'
import { answerText, quoteOf } from '../../lib/replies'
import { Icon } from '../icons'

/** What Chat shares with the bubbles: loaded entries (quote lookup) and which streaming replies get a stop button. */
export const ChatEntries = createContext<{ entries: Entry[]; stopIds: Set<string> }>({ entries: [], stopIds: new Set() })

function scrollToEntry(id: string) {
  const el = document.getElementById(`entry-${id}`)
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.classList.remove('entry-flash')
  void el.offsetWidth
  el.classList.add('entry-flash')
  setTimeout(() => el.classList.remove('entry-flash'), 2200)
}

/** One-line quote of the replied-to message above a bubble; click jumps to it. Nothing when the target is not loaded. */
export function QuoteLine({ replyTo }: { replyTo?: string }) {
  const { entries } = useContext(ChatEntries)
  const q = quoteOf(entries, replyTo)
  if (!q || !replyTo) return null
  return <button type="button" className="quote-line truncate" title={q} onClick={() => scrollToEntry(replyTo)}>{q}</button>
}

/** Pills under a bubble: the owner's toggle on click; the Bot's are marked and read-only. */
export function ReactionPills({ entry, reactions }: { entry: Entry; reactions?: Reaction[] }) {
  const [pending, setPending] = useState(false)
  if (!reactions?.length) return null
  const remove = (emoji: ReactionEmoji) => { setPending(true); api.react(entry.entryId, emoji, false).catch((e) => reportChatError(entry.agentId, e)).finally(() => setPending(false)) }
  return (
    <div className="reaction-pills">
      {reactions.map((r) => r.by === 'owner'
        ? <button key={r.emoji + r.by} type="button" className="reaction-pill mine" aria-label={`Remove your ${r.emoji} reaction`} disabled={pending} onClick={() => remove(r.emoji)}>{r.emoji}</button>
        : <span key={r.emoji + r.by} className="reaction-pill bot" title="Reacted by the Bot">{r.emoji}<span aria-hidden="true" className="reaction-mark">🤖</span><span className="sr-only">from the Bot</span></span>)}
    </div>
  )
}

/** Thumbs on an assistant reply. Down plus a note is saved as a correction for this Bot. */
export function FeedbackBar({ entry }: { entry: Entry }) {
  const body = entry.body.kind === 'assistant_text' ? entry.body : undefined
  const [note, setNote] = useState(body?.feedback?.note ?? '')
  const [ask, setAsk] = useState(false)
  const [pending, setPending] = useState(false)
  if (!body || body.streaming) return null
  const vote = body.feedback?.vote
  const send = (v: 'up' | 'down', n = '') => {
    setPending(true)
    api.feedback(entry.entryId, v, n).catch((e) => reportChatError(entry.agentId, e)).finally(() => setPending(false))
  }
  return (
    <div className="feedback-bar row gap" role="group" aria-label="Reply feedback">
      <button type="button" className="btn sm ghost" aria-pressed={vote === 'up'} disabled={pending} aria-label="Thumbs up" onClick={() => { setAsk(false); send('up') }}>👍</button>
      <button type="button" className="btn sm ghost" aria-pressed={vote === 'down'} disabled={pending} aria-label="Thumbs down" onClick={() => { setAsk(true); send('down') }}>👎</button>
      {ask && (
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); if (!note.trim()) return; send('down', note.trim()); setAsk(false) }}>
          <input aria-label="What was wrong" value={note} maxLength={240} placeholder="What should it do instead?" onChange={(e) => setNote(e.target.value)} />
          <button type="submit" className="btn sm" disabled={pending || !note.trim()}>Save</button>
        </form>
      )}
    </div>
  )
}

/** Toolbar for one message: react, Reply, and More (Copy, Quote, Save to Files). Hidden until the action area, toolbar, or menu is hovered; focus and touch keep it reachable. */
export function ReactionBar({ entry, reactions, quote, saveTo }: { entry: Entry; reactions?: Reaction[]; quote: string; saveTo?: string }) {
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState<'emoji' | 'more' | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'busy' | 'saved'>('idle')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(null) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open])
  const react = (emoji: ReactionEmoji) => {
    const on = !reactions?.some((r) => r.emoji === emoji && r.by === 'owner')
    setPending(true); setOpen(null)
    api.react(entry.entryId, emoji, on).catch((e) => reportChatError(entry.agentId, e)).finally(() => setPending(false))
  }
  const text = answerText(quote)
  const toggle = (k: 'emoji' | 'more') => setOpen((o) => (o === k ? null : k))
  const save = () => {
    if (!saveTo || saveState !== 'idle') return
    setSaveState('busy')
    api.saveToLibrary({ agentId: saveTo, text: quote, format: 'md' }).then(() => setSaveState('saved')).catch((e) => { reportChatError(entry.agentId, e); setSaveState('idle') })
  }
  return (
    <div ref={box} className={`reaction-bar${open ? ' open' : ''}`} role="toolbar" aria-label="Message actions">
      <div className="reaction-tools">
        <button type="button" aria-label="Add reaction" aria-haspopup="true" aria-expanded={open === 'emoji'} onClick={() => toggle('emoji')}><Icon name="smile" size={14} /></button>
        <button type="button" className="reply-btn" aria-label="Reply" onClick={() => emit('reply-to', { agentId: entry.agentId, entryId: entry.entryId, quote })}><Icon name="reply" size={14} /></button>
        <button type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={open === 'more'} onClick={() => toggle('more')}><Icon name="moreH" size={14} /></button>
        {open === 'emoji' && (
          <div className="bar-pop" role="group" aria-label="Reactions">
            {REACTION_EMOJI.map((e) => (
              <button key={e} type="button" disabled={pending} aria-label={`React ${e}`} aria-pressed={!!reactions?.some((r) => r.emoji === e && r.by === 'owner')} onClick={() => react(e)}>{e}</button>
            ))}
          </div>
        )}
        {open === 'more' && (
          <div className="bar-pop menu" role="menu" aria-label="More actions">
            <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(text).catch((e) => reportChatError(entry.agentId, e)); setOpen(null) }}>Copy</button>
            <button type="button" role="menuitem" onClick={() => { emit('quote-text', { agentId: entry.agentId, text }); setOpen(null) }}>Quote</button>
            {saveTo && <button type="button" role="menuitem" disabled={saveState !== 'idle'} onClick={save}>{saveState === 'saved' ? 'Saved' : 'Save to Files'}</button>}
          </div>
        )}
      </div>
    </div>
  )
}

/** Floating "Add to chat" button over a text selection inside the transcript; quotes it into the composer. */
export function SelectionQuote({ agentId }: { agentId: string }) {
  const [sel, setSel] = useState<{ x: number; y: number; text: string } | null>(null)
  useEffect(() => {
    const hide = () => setSel(null)
    const change = () => {
      const s = window.getSelection()
      const text = s?.toString().trim()
      const node = s?.anchorNode
      const host = (node instanceof Element ? node : node?.parentElement)?.closest('.transcript')
      if (!s || !text || s.rangeCount === 0 || !host || !host.contains(s.focusNode) || host.getAttribute('data-agent') !== agentId) return hide()
      const r = s.getRangeAt(0).getBoundingClientRect()
      const next = { x: r.left + r.width / 2, y: r.top, text }
      setSel((cur) => cur?.text === text ? cur : next)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    document.addEventListener('selectionchange', change); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('selectionchange', change); document.removeEventListener('keydown', key) }
  }, [agentId])
  if (!sel) return null
  // Portaled: a fixed button inside the scrolling transcript sits under that scroller, so the click never lands.
  return createPortal(
    <button type="button" className="btn sm selection-quote" style={{ left: sel.x, top: sel.y - 34 }} onMouseDown={(e) => e.preventDefault()} onClick={() => { emit('quote-text', { agentId, text: sel.text }); window.getSelection()?.removeAllRanges(); setSel(null) }}>Add to chat</button>,
    document.body,
  )
}
