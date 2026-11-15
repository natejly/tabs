import { MATE_COLORS, mateFor } from '@boathouse/protocol'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useAppOptional } from '../../context'
import { emit } from '../../lib/bus'
import { openMain } from '../../lib/mainChat'
import type { Shortcut } from '../../lib/mdShortcuts'
import { Icon } from '../icons'

/** Who "Ask about this" goes to: the file's creating Bot, else the chat's Bot. Null where there is no chat (a pop-out window). */
export function useAskTarget(agentId?: string) {
  const app = useAppOptional()
  const bot = app?.agents.find((a) => a.id === agentId && a.kind === 'bot') ?? app?.selected ?? undefined
  if (!app || !bot) return null
  const color = MATE_COLORS[mateFor(bot.id, bot.avatar, bot.isMain).color]
  return {
    bot, color,
    ask(text: string) {
      // The composer of that Bot's chat takes the quote; if another chat (or page) is showing, go there first and let it mount.
      // Selecting a Bot opens no pane since the workbench (#828): open its Main chat beside the viewer, or the quote has no composer to land in.
      if (app.view !== 'chat' || app.selectedId !== bot.id || ![...document.querySelectorAll('[role="region"]')].some((r) => r.getAttribute('aria-label') === `Chat with ${bot.name}`)) { app.navigate(`chat:${bot.id}`); void openMain(bot.id, bot.currentSessionId, { beside: true }); setTimeout(() => emit('quote-text', { agentId: bot.id, text }), 300) }
      else emit('quote-text', { agentId: bot.id, text })
    },
  }
}

const FORMATS: { n: Shortcut; label: string; node: React.ReactNode }[] = [
  { n: 'bold', label: 'Bold', node: <b>B</b> },
  { n: 'italic', label: 'Italic', node: <i>I</i> },
  { n: 'strike', label: 'Strikethrough', node: <s>S</s> },
  { n: 'code', label: 'Code', node: <Icon name="code" size={13} /> },
  { n: 'link', label: 'Link', node: <Icon name="attach" size={13} /> },
  { n: 'ul', label: 'Bulleted list', node: <Icon name="tasks" size={13} /> },
]

/** Floating toolbar over a text selection inside `root`: formatting (when `format` is given, i.e. while editing) and "Ask <Bot> about this", which quotes the passage into that Bot's composer. */
export function SelectionBar({ root, agentId, format }: { root: RefObject<HTMLElement>; agentId?: string; format?(n: Shortcut): void }) {
  const [sel, setSel] = useState<{ x: number; y: number; text: string } | null>(null)
  const [sent, setSent] = useState(false)
  const target = useAskTarget(agentId)
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const change = () => {
      const s = window.getSelection()
      const text = s?.toString().trim()
      const el = root.current
      const a = s?.anchorNode
      if (!s || !text || !el || s.rangeCount === 0 || !a || !el.contains(a) || !s.focusNode || !el.contains(s.focusNode)) return setSel(null)
      const r = s.getRangeAt(0).getBoundingClientRect()
      if (!r.width && !r.height) return setSel(null)
      setSel((cur) => (cur && cur.text === text && Math.abs(cur.y - r.top) < 1 ? cur : { x: r.left + r.width / 2, y: r.top, text }))
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setSel(null) }
    document.addEventListener('selectionchange', change); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('selectionchange', change); document.removeEventListener('keydown', key) }
  }, [root])
  if (!sel || (!target && !format)) return null
  const left = Math.max(8, Math.min(sel.x, window.innerWidth - 8))
  return createPortal(
    <div ref={bar} className="sel-bar" role="toolbar" aria-label="Selection" style={{ left, top: Math.max(8, sel.y - 8) }} onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('select')) e.preventDefault() }}>
      {format && (
        <div className="sel-group" role="group" aria-label="Format">
          <select className="select sm sel-text" aria-label="Text style" value="" onChange={(e) => { if (e.target.value) format(e.target.value as Shortcut) }}>
            <option value="">Text</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option>
          </select>
          {FORMATS.map((f) => <button key={f.n} type="button" className="btn sm ghost icon" aria-label={f.label} onClick={() => format(f.n)}>{f.node}</button>)}
        </div>
      )}
      {target && (
        <button type="button" className="sel-ask" style={{ background: target.color }} onClick={() => { target.ask(sel.text); setSent(true); setTimeout(() => { setSent(false); setSel(null); window.getSelection()?.removeAllRanges() }, 900) }}>
          {sent ? 'Added to chat' : `Ask ${target.bot.name} about this`}
        </button>
      )}
    </div>,
    document.body,
  )
}
