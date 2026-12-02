import { REACTION_EMOJI, type Entry, type Reaction, type ReactionEmoji } from '@boathouse/protocol'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api'
import { emit, reportChatError } from '../../lib/bus'
import { answerText, quoteOf } from '../../lib/replies'
import { Icon } from '../icons'
import { Button, Menu, Popover, Tip } from '../../ui'

/** What Chat shares with the bubbles: loaded entries (quote lookup) and which streaming replies get a stop button. */
export const ChatEntries = createContext<{ entries: Entry[] }>({ entries: [] })

function scrollToEntry(id: string) {
  const el = document.getElementById(`entry-${id}`)
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.classList.remove('entry-flash')
  void el.offsetWidth
  el.classList.add('entry-flash')
  setTimeout(() => el.classList.remove('entry-flash'), 2200)
}

/** iMessage-style mini bubble above a reply, in the quoted message's own style and side, hooked to the reply; click jumps to the original. Nothing when the target is not loaded. */
export function QuoteLine({ replyTo }: { replyTo?: string }) {
  const { entries } = useContext(ChatEntries)
  const q = quoteOf(entries, replyTo)
  if (!q || !replyTo) return null
  const b = entries.find((e) => e.entryId === replyTo)?.body
  const side = b?.kind === 'user_message' && !b.from ? 'user' : 'agent'
  return <Tip label={quoteOf(entries, replyTo, 2000)!}><button type="button" className={`quote-line q-${side}`} onClick={() => scrollToEntry(replyTo)}><span className="q-text">{q}</span></button></Tip>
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
        : <span key={r.emoji + r.by} className="reaction-pill bot" title="Reacted by the Bot">{r.emoji}<span className="sr-only">from the Bot</span></span>)}
    </div>
  )
}

/** Toolbar for one message: Copy (turns into a check), react, Reply, and More (Quote, Save to Files). Hidden until the action area, toolbar, or menu is hovered; focus and touch keep it reachable. */
const COPIED_MS = 1500

export function ReactionBar({ entry, reactions, quote, saveTo }: { entry: Entry; reactions?: Reaction[]; quote: string; saveTo?: string }) {
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState<'emoji' | 'more' | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'busy' | 'saved'>('idle')
  const [copied, setCopied] = useState(false)
  const copiedT = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(copiedT.current), [])
  const emojiBtn = useRef<HTMLButtonElement>(null)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const react = (emoji: ReactionEmoji) => {
    const on = !reactions?.some((r) => r.emoji === emoji && r.by === 'owner')
    setPending(true); setOpen(null)
    api.react(entry.entryId, emoji, on).catch((e) => reportChatError(entry.agentId, e)).finally(() => setPending(false))
  }
  const text = answerText(quote)
  const toggle = (k: 'emoji' | 'more') => setOpen((o) => (o === k ? null : k))
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); clearTimeout(copiedT.current); copiedT.current = setTimeout(() => setCopied(false), COPIED_MS) }).catch((e) => reportChatError(entry.agentId, e))
  }
  const save = () => {
    if (!saveTo || saveState !== 'idle') return
    setSaveState('busy')
    api.saveToLibrary({ agentId: saveTo, text: quote, format: 'md' }).then(() => setSaveState('saved')).catch((e) => { reportChatError(entry.agentId, e); setSaveState('idle') })
  }
  return (
    <div className={`reaction-bar${open || copied ? ' open' : ''}`} role="toolbar" aria-label="Message actions">
      <div className="reaction-tools">
        {/* Copy is one click and says it worked: the icon morphs into a check for a moment (the bar stays lit while it shows). */}
        <Tip label={copied ? 'Copied' : 'Copy'}><Button variant="ghost" size="sm" className={`copy-btn${copied ? ' copied' : ''}`} aria-label={copied ? 'Copied' : 'Copy'} onClick={copy}><span className="copy-ico" aria-hidden="true"><Icon name="copy" size={14} /><Icon name="check" size={14} /></span></Button></Tip>
        <span className="sr-only" role="status">{copied ? 'Copied' : ''}</span>
        <button ref={emojiBtn} type="button" aria-label="Add reaction" aria-haspopup="true" aria-expanded={open === 'emoji'} onClick={() => toggle('emoji')}><Icon name="smile" size={14} /></button>
        <button type="button" className="reply-btn" aria-label="Reply" onClick={() => emit('reply-to', { agentId: entry.agentId, entryId: entry.entryId, quote })}><Icon name="reply" size={14} /></button>
        <button ref={moreBtn} type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={open === 'more'} onClick={() => toggle('more')}><Icon name="moreH" size={14} /></button>
        {open === 'emoji' && (
          <Popover anchor={emojiBtn} onClose={() => setOpen(null)} side="bottom" align="end" role="group" label="Reactions" className="reaction-emoji-picker">
            {REACTION_EMOJI.map((e) => (
              <button key={e} type="button" className="reaction-emoji" disabled={pending} aria-label={`React ${e}`} aria-pressed={!!reactions?.some((r) => r.emoji === e && r.by === 'owner')} onClick={() => react(e)}>{e}</button>
            ))}
          </Popover>
        )}
        {open === 'more' && (
          <Menu anchor={moreBtn} onClose={() => setOpen(null)} side="bottom" align="end" label="More actions" items={[
            { label: 'Quote', onSelect: () => emit('quote-text', { agentId: entry.agentId, text }) },
            ...(saveTo ? [{ label: saveState === 'saved' ? 'Saved' : 'Save to Files', disabled: saveState !== 'idle', keepOpen: true, onSelect: save }] : []),
          ]} />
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
    <Button type="button" style={{ left: sel.x, top: sel.y - 34 }} onMouseDown={(e) => e.preventDefault()} onClick={() => { emit('quote-text', { agentId, text: sel.text }); window.getSelection()?.removeAllRanges(); setSel(null) }} size="sm" className="selection-quote">Add to chat</Button>,
    document.body,
  )
}
