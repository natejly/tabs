import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { useLastReply } from '../lib/lastReply'
import { Icon } from './icons'
import { reportChatError } from '../lib/bus'
import { Button } from '../ui'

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
            <Button type="button" onClick={onOpen} variant="ghost" size="sm">Open chat <kbd className="kbd">⌘J</kbd></Button>
            {card && <Button type="button" aria-label="Dismiss reply" onClick={() => setDismissed(card.id)} variant="ghost" size="sm" className="icon"><Icon name="x" size={12} /></Button>}
          </div>
        </div>
      )}
      <div className="fc-bar">
        {agent
          ? <textarea ref={area} rows={1} value={text} placeholder={`Message ${name}…`} aria-label={`Message ${name}`} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          : <Button type="button" onClick={onOpen} variant="ghost">Open the crew chat <kbd className="kbd">⌘J</kbd></Button>}
        {agent && <Button type="button" aria-label="Send" disabled={!text.trim()} onClick={send} variant="primary" size="sm" className="fc-send"><Icon name="send" size={14} /></Button>}
      </div>
    </div>
  )
}
