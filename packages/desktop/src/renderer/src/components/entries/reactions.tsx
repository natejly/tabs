import { REACTION_EMOJI, type Entry, type Reaction, type ReactionEmoji } from '@boathouse/protocol'
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api'
import { emit, reportChatError } from '../../lib/bus'
import { answerText, quoteOf } from '../../lib/replies'
import { Icon } from '../icons'
import { Button, Menu, Popover, Tip } from '../../ui'
import { clock } from '../../lib/timeFormat'
import { msgTime } from '../../lib/msgTime'
import { watchBar } from '../../lib/barPlace'
import { useReadAloud } from '../../lib/readAloud'
import { t } from '../../../../shared/i18n'

/** What Chat shares with the bubbles: the loaded entries (quote lookup), as a store so a streamed token wakes only the rows whose selected answer changed, not every row. */
export interface ChatEntriesStore { get(): Entry[]; subscribe(cb: () => void): () => void }
export const staticChatEntries = (entries: Entry[]): ChatEntriesStore => ({ get: () => entries, subscribe: () => () => {} })
export const ChatEntries = createContext<ChatEntriesStore>(staticChatEntries([]))

/** A live store for Chat: `set` swaps the entries silently (during render, so children read them at once); `notify` runs after commit. */
export function createChatEntriesStore(): ChatEntriesStore & { set(e: Entry[]): void; notify(): void } {
  let cur: Entry[] = []
  const subs = new Set<() => void>()
  return { get: () => cur, set: (e) => { cur = e }, notify: () => subs.forEach((f) => f()), subscribe: (cb) => (subs.add(cb), () => { subs.delete(cb) }) }
}

/** Derive a primitive (or otherwise stable) value from the chat's entries; re-renders only when it changes. */
export function useChatSelect<T>(select: (entries: Entry[]) => T): T {
  const store = useContext(ChatEntries)
  const snap = () => select(store.get())
  return useSyncExternalStore(store.subscribe, snap, snap)
}

// The owner's own reaction shows at once; the server's entry update confirms it (override dropped), a failed request rolls it back.
const own = new Map<string, Map<ReactionEmoji, boolean>>() // entryId -> emoji -> wanted
const ownVer = new Map<string, number>()
const ownSubs = new Set<() => void>()
const setOwn = (entryId: string, emoji: ReactionEmoji, on: boolean | null) => {
  const m = own.get(entryId) ?? new Map<ReactionEmoji, boolean>()
  if (on === null) m.delete(emoji); else m.set(emoji, on)
  if (m.size) own.set(entryId, m); else own.delete(entryId)
  ownVer.set(entryId, (ownVer.get(entryId) ?? 0) + 1)
  ownSubs.forEach((f) => f())
}
/** `reactions` as the owner sees them: the server's, with their unconfirmed toggles applied. */
export function useReactions(entryId: string, reactions: Reaction[] | undefined): Reaction[] | undefined {
  const ver = useSyncExternalStore((f) => (ownSubs.add(f), () => void ownSubs.delete(f)), () => ownVer.get(entryId) ?? 0, () => 0)
  useEffect(() => { // the server caught up: drop what it now agrees with
    const m = own.get(entryId)
    if (m) for (const [emoji, on] of m) if ((reactions ?? []).some((r) => r.emoji === emoji && r.by === 'owner') === on) setOwn(entryId, emoji, null)
  }, [entryId, reactions])
  return useMemo(() => {
    const m = own.get(entryId)
    if (!m?.size) return reactions
    const base = (reactions ?? []).filter((r) => !(r.by === 'owner' && m.has(r.emoji)))
    return [...base, ...[...m].filter(([, on]) => on).map(([emoji]) => ({ emoji, by: 'owner' as const, at: 0 }))]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, reactions, ver])
}
/** Toggle the owner's reaction: optimistic, rolled back when the request fails. */
function toggleReaction(entry: Entry, emoji: ReactionEmoji, on: boolean): Promise<void> {
  setOwn(entry.entryId, emoji, on)
  return api.react(entry.entryId, emoji, on).then(() => {}, (e) => { setOwn(entry.entryId, emoji, null); reportChatError(entry.agentId, e) })
}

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
  const q = useChatSelect((entries) => quoteOf(entries, replyTo))
  const full = useChatSelect((entries) => quoteOf(entries, replyTo, 2000))
  const side = useChatSelect((entries) => { const b = entries.find((e) => e.entryId === replyTo)?.body; return b?.kind === 'user_message' && !b.from ? 'user' : 'agent' })
  if (!q || !replyTo) return null
  return <Tip label={full!}><button type="button" className={`quote-line q-${side}`} onClick={() => scrollToEntry(replyTo)}><span className="q-text">{q}</span></button></Tip>
}

/** Pills under a bubble: the owner's toggle on click; the Bot's are marked and read-only. */
export function ReactionPills({ entry, reactions: server }: { entry: Entry; reactions?: Reaction[] }) {
  const reactions = useReactions(entry.entryId, server)
  if (!reactions?.length) return null
  const remove = (emoji: ReactionEmoji) => { void toggleReaction(entry, emoji, false) }
  return (
    <div className="reaction-pills">
      {reactions.map((r) => r.by === 'owner'
        ? <button key={r.emoji + r.by} type="button" className="reaction-pill mine" aria-label={`Remove your ${r.emoji} reaction`} onClick={() => remove(r.emoji)}>{r.emoji}</button>
        : <Tip key={r.emoji + r.by} label={t('Reacted by the Bot')}><span className="reaction-pill bot">{r.emoji}<span className="sr-only">{t('from the Bot')}</span></span></Tip>)}
    </div>
  )
}

/** Toolbar for one message: Copy (turns into a check), react, Reply, and More (Quote, Save to Files). Hidden until the action area, toolbar, or menu is hovered; focus and touch keep it reachable. */
const COPIED_MS = 1500

export function ReactionBar({ entry, reactions: server, quote, saveTo }: { entry: Entry; reactions?: Reaction[]; quote: string; saveTo?: string }) {
  const reactions = useReactions(entry.entryId, server)
  const [open, setOpen] = useState<'emoji' | 'more' | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'busy' | 'saved'>('idle')
  const [copied, setCopied] = useState(false)
  const copiedT = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(copiedT.current), [])
  const emojiBtn = useRef<HTMLButtonElement>(null)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => watchBar(bar.current!), [])
  const aloud = useReadAloud(entry.entryId)
  const react = (emoji: ReactionEmoji) => {
    const on = !reactions?.some((r) => r.emoji === emoji && r.by === 'owner')
    setOpen(null)
    void toggleReaction(entry, emoji, on)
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
    <div ref={bar} className={`reaction-bar${open || copied ? ' open' : ''}`} role="toolbar" aria-label={t('Message actions')}>
      <div className="reaction-tools">
        {/* Copy is one click and says it worked: the icon morphs into a check for a moment (the bar stays lit while it shows). */}
        <Tip side="top" label={copied ? t('Copied') : t('Copy')}><Button variant="ghost" size="sm" className={`copy-btn${copied ? ' copied' : ''}`} aria-label={copied ? t('Copied') : t('Copy')} onClick={copy}><span className="copy-ico" aria-hidden="true"><Icon name="copy" size={14} /><Icon name="check" size={14} /></span></Button></Tip>
        <span className="sr-only" role="status">{copied ? t('Copied') : ''}</span>
        {aloud.supported && quote.trim() && <Tip side="top" label={aloud.on ? t('Stop reading') : t('Read aloud')}><Button variant="ghost" size="sm" aria-label={aloud.on ? t('Stop reading') : t('Read aloud')} aria-pressed={aloud.on} onClick={(e) => aloud.toggle(text, e.currentTarget)}><Icon name={aloud.on ? 'stop' : 'speaker'} size={14} /></Button></Tip>}
        <Tip side="top" label={t('Add reaction')}><button ref={emojiBtn} type="button" aria-label={t('Add reaction')} aria-haspopup="true" aria-expanded={open === 'emoji'} onClick={() => toggle('emoji')}><Icon name="smile" size={14} /></button></Tip>
        <Tip side="top" label={t('Reply')}><button type="button" className="reply-btn" aria-label={t('Reply')} onClick={() => emit('reply-to', { agentId: entry.agentId, entryId: entry.entryId, quote })}><Icon name="reply" size={14} /></button></Tip>
        <Tip side="top" label={t('More actions')}><button ref={moreBtn} type="button" aria-label={t('More actions')} aria-haspopup="menu" aria-expanded={open === 'more'} onClick={() => toggle('more')}><Icon name="moreH" size={14} /></button></Tip>
        {entry.createdAt > 0 && <Tip side="top" label={msgTime(entry.createdAt)} whenCut><time className="reaction-time hint" dateTime={new Date(entry.createdAt).toISOString()}>{clock(entry.createdAt)}</time></Tip>}
        {open === 'emoji' && (
          <Popover anchor={emojiBtn} onClose={() => setOpen(null)} side="bottom" align="end" role="group" label={t('Reactions')} className="reaction-emoji-picker">
            {REACTION_EMOJI.map((e) => (
              <button key={e} type="button" className="reaction-emoji" aria-label={`React ${e}`} aria-pressed={!!reactions?.some((r) => r.emoji === e && r.by === 'owner')} onClick={() => react(e)}>{e}</button>
            ))}
          </Popover>
        )}
        {open === 'more' && (
          <Menu anchor={moreBtn} onClose={() => setOpen(null)} side="bottom" align="end" label={t('More actions')} items={[
            { label: t('Quote'), onSelect: () => emit('quote-text', { agentId: entry.agentId, text }) },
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
    <Button type="button" style={{ left: sel.x, top: sel.y - 34 }} onMouseDown={(e) => e.preventDefault()} onClick={() => { emit('quote-text', { agentId, text: sel.text }); window.getSelection()?.removeAllRanges(); setSel(null) }} size="sm" className="selection-quote">{t('Add to chat')}</Button>,
    document.body,
  )
}
