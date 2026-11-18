import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { useLastReply } from '../lib/lastReply'
import { Icon } from './icons'
import { reportChatError } from '../lib/bus'

const plain = (t: string): string => t.replace(/```[\s\S]*?```/g, ' code ').replace(/[*_`#>]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()

/** Full screen: the chat is not a strip but a composer floating at the bottom, on the chat's side, with the Bot's latest reply above it. ⌘J still brings the whole chat over as a drawer. */
export function FloatingChat({ onOpen }: { onOpen(): void }) {
  const { selected: agent, selectedCrew: crew } = useApp()
  const reply = useLastReply(agent?.id)
  const [text, setText] = useState('')
  const [dismissed, setDismissed] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 120)}px` } }, [text])
  if (!agent && !crew) return null
  const name = agent?.name ?? crew!.name
  const working = agent?.status === 'working' || agent?.status === 'thinking'
  const card = reply && dismissed !== reply.id ? reply : null
  const send = () => {
    const t = text.trim()
    if (!t || !agent) return
    setText(''); if (reply) setDismissed(reply.id)
    api.sendPrompt(agent.id, t).catch((e) => reportChatError(agent.id, e))
  }
  return (
    <div className="fc" role="group" aria-label={`Message ${name}`}>
      {(card || working) && (
        <div className="fc-card" role="status">
          <div className="fc-text">{working && !card ? `${name} is working…` : plain(card!.text)}</div>
          <div className="fc-actions">
            <button type="button" className="btn ghost sm" onClick={onOpen}>Open chat <kbd className="kbd">⌘J</kbd></button>
            {card && <button type="button" className="btn ghost icon sm" aria-label="Dismiss reply" onClick={() => setDismissed(card.id)}><Icon name="x" size={12} /></button>}
          </div>
        </div>
      )}
      <div className="fc-bar">
        {agent
          ? <textarea ref={area} rows={1} value={text} placeholder={`Message ${name}…`} aria-label={`Message ${name}`} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          : <button type="button" className="btn ghost" onClick={onOpen}>Open the crew chat <kbd className="kbd">⌘J</kbd></button>}
        {agent && <button type="button" className="btn primary sm fc-send" aria-label="Send" disabled={!text.trim()} onClick={send}><Icon name="send" size={14} /></button>}
      </div>
    </div>
  )
}
