import { useState } from 'react'
import { mockBots } from '../lib/mock'
import { Avatar, Tip } from '../ui'
import { BotChip, BotLabel, BotPicker } from './BotId'
import { OverlapDialog } from './OverlapDialog'

/** Dev-only (`#botid`, `#botid-dialog`): the Bot identity pieces from fixtures, for the screenshot hook. */
export function BotIdGallery() {
  const bots = mockBots()
  const [active, setActive] = useState('b-scout')
  if (location.hash === '#botid-dialog') {
    return <OverlapDialog name="Mailer" role="Mail & calendar" onUse={() => {}} onAdd={() => {}} onCreate={() => {}} onClose={() => {}} />
  }
  const open = bots.find((b) => b.id === active)!
  const [mailer, scout, ledger] = [bots[1], bots[2], bots[3]]
  return (
    <div className="botid-gallery">
      <nav className="rail" aria-label="Main">
        <div className="rail-drag" />
        <div className="rail-scroll">
          {bots.map((a) => (
            <Tip key={a.id} side="right" label={<BotLabel agent={a} meta={a.status === 'idle' ? 'Idle' : a.status === 'waiting' ? 'Needs your OK' : a.status === 'working' ? 'Working' : 'Thinking'} />}>
              <button className={`rail-tile rail-bot${a.id === active ? ' active' : ''}`} aria-label={a.name} onClick={() => setActive(a.id)}><Avatar agent={a} size={38} /></button>
            </Tip>
          ))}
        </div>
      </nav>
      <div className="stack-col">
        <header className="chat-head">
          <Avatar agent={open} size="md" />
          <div className="chat-title"><BotLabel agent={open} heading meta={<span className="status"><span className={`dot ${open.status}`} aria-hidden="true" /> {open.status === 'working' ? 'Working' : 'Idle'}</span>} /></div>
        </header>
        <BotPicker agents={bots.slice(1)} index={1} onPick={() => {}} />
        <p>
          <BotChip agent={mailer} from /> <BotChip agent={scout} at /> <BotChip agent={ledger} at />
        </p>
        <BotLabel agent={mailer} variant="inline" swatch />
      </div>
    </div>
  )
}
