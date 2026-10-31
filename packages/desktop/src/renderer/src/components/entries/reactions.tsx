import { REACTION_EMOJI, type Entry, type Reaction, type ReactionEmoji } from '@grokbot/protocol'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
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

/** Hover toolbar beside a bubble: react (emoji popover), Reply, and a More menu (Copy, Quote). */
export function ReactionBar({ entry, reactions, quote }: { entry: Entry; reactions?: Reaction[]; quote: string }) {
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState<'emoji' | 'more' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = box.current?.parentElement
    if (!host) return
    let t = 0
    const show = () => { clearTimeout(t); host.classList.add('bar-on') }
    const hide = () => { t = window.setTimeout(() => host.classList.remove('bar-on'), 180) }
    host.addEventListener('pointerenter', show)
    host.addEventListener('pointerleave', hide)
    return () => { clearTimeout(t); host.classList.remove('bar-on'); host.removeEventListener('pointerenter', show); host.removeEventListener('pointerleave', hide) }
  }, [])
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
  return (
    <div ref={box} className={`reaction-bar${open ? ' open' : ''}`} role="toolbar" aria-label="Message actions">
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
        </div>
      )}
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
      if (!s || !text || s.rangeCount === 0 || !host || !host.contains(s.focusNode)) return hide()
      const r = s.getRangeAt(0).getBoundingClientRect()
      setSel({ x: r.left + r.width / 2, y: r.top, text })
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    document.addEventListener('selectionchange', change); document.addEventListener('keydown', key); window.addEventListener('scroll', hide, true)
    return () => { document.removeEventListener('selectionchange', change); document.removeEventListener('keydown', key); window.removeEventListener('scroll', hide, true) }
  }, [])
  if (!sel) return null
  return <button type="button" className="btn sm selection-quote" style={{ left: sel.x, top: sel.y }} onMouseDown={(e) => e.preventDefault()} onClick={() => { emit('quote-text', { agentId, text: sel.text }); window.getSelection()?.removeAllRanges(); setSel(null) }}>Add to chat</button>
}
