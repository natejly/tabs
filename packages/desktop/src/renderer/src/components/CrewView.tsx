import { useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { roleLine } from '../lib/crew'
import { Avatar, Tip } from '../ui'
import { BotMessages } from './BotMessages'
import { Chat } from './Chat'
import { CrewSettings } from './CrewSettings'
import { Icon } from './icons'

type Tab = 'thread' | 'activity'

/** A crew: header (name, members, settings, Stop) over the shared Thread or the Bot-to-Bot Activity. */
export function CrewView() {
  const { selectedCrew: crew, agents, crewFloors, select, devMode } = useApp()
  const [tab, setTab] = useState<Tab>('thread')
  const [settings, setSettings] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!crew) return null
  const members = crew.memberIds.map((id) => agents.find((a) => a.id === id)).filter((a) => !!a)
  const running = crewFloors[crew.id]?.running === true

  return (
    <>
      <Chat
        header={(toggle) => (
          <>
            <header className="chat-head crew-head">
              <span className="crew-swatch" aria-hidden="true"><Icon name="folder" size={18} /></span>
              <div className="chat-title">
                <h1 className="truncate">{crew.name}</h1>
                <span className="status">Crew · {members.length} {members.length === 1 ? 'Bot' : 'Bots'}</span>
              </div>
              <div className="crew-members" role="list" aria-label="Members">
                {members.map((a) => (
                  <Tip key={a.id} label={<><strong>{a.name}</strong>{roleLine(a.instructions) && <><br />{roleLine(a.instructions)}</>}</>}>
                    <button className="crew-member" role="listitem" aria-label={`Chat with ${a.name}`} onClick={() => select(a.id)}><Avatar agent={a} size={28} /></button>
                  </Tip>
                ))}
              </div>
              <span className="spacer" />
              {running && (
                <button className="btn danger sm" onClick={() => api.stopCrew(crew.id).catch((e) => setErr(errText(e)))}>
                  <Icon name="stop" size={14} /> Stop
                </button>
              )}
              <Tip label="Crew settings">
                <button className="btn ghost icon" aria-label="Crew settings" onClick={() => setSettings(true)}><Icon name="settings" /></button>
              </Tip>
              {toggle}
            </header>
            {devMode && (
              <div className="tabs crew-tabs" role="tablist">
                {(['thread', 'activity'] as const).map((t) => (
                  <button key={t} type="button" role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'thread' ? 'Thread' : 'Activity'}</button>
                ))}
              </div>
            )}
            {err && <div className="error-text crew-err" role="alert">{err}</div>}
          </>
        )}
        view={devMode && tab === 'activity' ? <div className="crew-activity"><BotMessages crewId={crew.id} /></div> : undefined}
      />
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
    </>
  )
}
