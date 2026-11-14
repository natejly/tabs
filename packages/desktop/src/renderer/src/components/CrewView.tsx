import { CREW_STYLES, type CrewStyle } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { roleLine } from '../lib/crew'
import { memberMood, memberOverlay, styleLabel } from '../lib/floor'
import { ContextMenu, CrewAvatar, Tip, type MenuItem } from '../ui'
import { BotMessages } from './BotMessages'
import { Chat } from './Chat'
import { CrewFloorBar } from './CrewFloorBar'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { CrewSettings } from './CrewSettings'
import { Icon } from './icons'

type Tab = 'thread' | 'activity'

/** A crew: header (name, style, settings), member strip, floor bar over the shared Thread or the Bot-to-Bot Activity. */
export function CrewView() {
  const { selectedCrew: crew, agents, crewFloors, select, devMode, setCrews } = useApp()
  const [tab, setTab] = useState<Tab>('thread')
  const [settings, setSettings] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [memberMenu, setMemberMenu] = useState<{ bot: NonNullable<(typeof members)[number]>; x: number; y: number } | null>(null)
  if (!crew) return null
  const members = crew.memberIds.map((id) => agents.find((a) => a.id === id)).filter((a) => !!a)
  const floor = crewFloors[crew.id]
  const setStyle = (style: CrewStyle) => api.updateCrew(crew.id, { style }).then(() => api.crews().then(setCrews)).catch((e) => setErr(errText(e)))

  return (
    <>
      <Chat
        header={(toggle) => (
          <>
            <header className="chat-head crew-head">
              <CrewAvatar members={members} size={36} />
              <div className="chat-title">
                <h1 className="truncate">{crew.name}</h1>
                <span className="status">Crew · {members.length} {members.length === 1 ? 'Bot' : 'Bots'}</span>
              </div>
              <span className="spacer" />
              <label className="crew-style">
                <span className="sr-only">Speaking style</span>
                <select value={crew.style} aria-label="Speaking style" onChange={(e) => void setStyle(e.target.value as CrewStyle)}>
                  {CREW_STYLES.map((st) => <option key={st} value={st}>{styleLabel(st)}</option>)}
                </select>
              </label>
              <Tip label="Crew settings">
                <button className="btn ghost icon" aria-label="Crew settings" onClick={() => setSettings(true)}><Icon name="settings" /></button>
              </Tip>
              {toggle}
            </header>
            <div className="floor-strip" role="list" aria-label="Members">
              {members.map((a) => {
                const o = memberOverlay(crew, a.id, floor)
                const thinking = !!floor?.thinking.includes(a.id)
                const label = [a.name, o.star && 'lead Bot', o.tag && o.tag !== 'lead' && o.tag, 'open chat'].filter(Boolean).join(', ')
                return (
                  <Tip key={a.id} label={<><strong>{a.name}</strong>{roleLine(a.instructions) && <><br />{roleLine(a.instructions)}</>}{o.focus && <><br />{o.focus}</>}</>}>
                    <button type="button" role="listitem" className={`floor-mate bot-scope${o.ring ? ' ring' : ''}${o.dim ? ' dim' : ''}${o.dashed ? ' dashed' : ''}`} style={botStyleOf(a) as React.CSSProperties} aria-label={label} onClick={() => select(a.id)}
                      onContextMenu={(e) => { e.preventDefault(); setMemberMenu({ bot: a, x: e.clientX, y: e.clientY }) }}>
                      <span className="floor-mate-ava">
                        <BotCrewmate agent={a} mood={memberMood(a.status, thinking)} size={40} />
                        {o.star && <span className="floor-star" aria-hidden="true">★</span>}
                      </span>
                      <span className="floor-mate-name truncate">{a.name}</span>
                      <span className="floor-mate-tag" aria-hidden="true">{o.tag}</span>
                    </button>
                  </Tip>
                )
              })}
            </div>
            <div className="tabs crew-tabs" role="tablist">
              <button type="button" role="tab" className="tab" aria-selected={tab === 'thread'} onClick={() => setTab('thread')}>Thread</button>
              {devMode && <button type="button" role="tab" className="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>Activity</button>}
            </div>
            {err && <div className="error-text crew-err" role="alert">{err}</div>}
          </>
        )}
        floorBar={<CrewFloorBar key={crew.id} crew={crew} members={members} floor={floor} />}
        view={devMode && tab === 'activity' ? <div className="crew-activity"><BotMessages crewId={crew.id} /></div> : undefined}
      />
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
      {memberMenu && <ContextMenu x={memberMenu.x} y={memberMenu.y} onClose={() => setMemberMenu(null)} items={[
        { label: `Open ${memberMenu.bot.name}`, icon: 'info', onSelect: () => select(memberMenu.bot.id) },
        { label: 'Remove from crew', icon: 'x', danger: true, onSelect: () => api.updateCrew(crew.id, { memberIds: crew.memberIds.filter((id) => id !== memberMenu.bot.id) }).then(() => api.crews().then(setCrews)).catch((e) => setErr(errText(e))) },
      ] satisfies MenuItem[]} />}
    </>
  )
}
