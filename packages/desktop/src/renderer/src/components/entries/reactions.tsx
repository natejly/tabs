import { REACTION_EMOJI, type Entry, type Reaction, type ReactionEmoji } from '@grokbot/protocol'
import { createContext, useContext, useState } from 'react'
import { api } from '../../api'
import { emit, reportChatError } from '../../lib/bus'
import { quoteOf } from '../../lib/replies'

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

/** Hover bar: the emoji set plus Reply. */
export function ReactionBar({ entry, reactions, quote }: { entry: Entry; reactions?: Reaction[]; quote: string }) {
  const [pending, setPending] = useState(false)
  const react = (emoji: ReactionEmoji) => {
    const on = !reactions?.some((r) => r.emoji === emoji && r.by === 'owner')
    setPending(true)
    api.react(entry.entryId, emoji, on).catch((e) => reportChatError(entry.agentId, e)).finally(() => setPending(false))
  }
  return (
    <div className="reaction-bar" role="toolbar" aria-label="React or reply">
      {REACTION_EMOJI.map((e) => (
        <button key={e} type="button" disabled={pending} aria-label={`React ${e}`} aria-pressed={!!reactions?.some((r) => r.emoji === e && r.by === 'owner')} onClick={() => react(e)}>{e}</button>
      ))}
      <button type="button" className="reply-btn" onClick={() => emit('reply-to', { agentId: entry.agentId, entryId: entry.entryId, quote })}>Reply</button>
    </div>
  )
}
