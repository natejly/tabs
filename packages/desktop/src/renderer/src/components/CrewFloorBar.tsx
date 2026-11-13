import type { Agent, Crew, CrewFloor, FloorOverride } from '@boathouse/protocol'
import { MAX_DISCUSS_ROUNDS } from '@boathouse/protocol'
import { useEffect, useId, useState } from 'react'
import { api, errText } from '../api'
import { chipsModel, clampRounds, nextLine } from '../lib/floor'
import { Icon } from './icons'

/** Above the crew composer: who speaks next and why, plus the owner's one-message overrides. */
export function CrewFloorBar({ crew, members, floor }: { crew: Crew; members: Agent[]; floor?: CrewFloor }) {
  const [armed, setArmed] = useState<FloorOverride | null>(null)
  const [justId, setJustId] = useState('')
  const [picking, setPicking] = useState(false)
  const [rounds, setRounds] = useState(crew.discussRounds)
  const [why, setWhy] = useState(false)
  const [hover, setHover] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const whyId = useId()
  const running = floor?.running === true
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? 'A Bot'
  const line = nextLine(floor, nameOf)
  const chips = chipsModel(members, armed, { rounds, justId })

  // The server consumes the arm when the owner's message goes out; a run starting is the signal, so the chips fall back.
  useEffect(() => { if (running) { setArmed(null); setPicking(false) } }, [running])

  const arm = (o: FloorOverride | null) => {
    setArmed(o)
    setErr(null)
    api.armCrew(crew.id, o).catch((e) => { setArmed(null); setErr(errText(e)) })
  }
  const pct = line ? Math.round(line.confidence * 100) : 0

  return (
    <div className="floor-bar">
      {line && (
        <div className="floor-next" role="status">
          <span className="floor-next-text"><strong>{line.head}</strong>{line.tail}</span>
          <span className="floor-why-wrap" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
            <button type="button" className="floor-why-btn" aria-label="Why this pick" aria-expanded={why} aria-controls={whyId} onClick={() => setWhy((v) => !v)}><Icon name="info" size={14} /></button>
            {(why || hover) && (
              <div id={whyId} className="floor-why" role="region" aria-label="Why this pick">
                <strong>Why this pick</strong>
                <p>{line.reason || 'No reason given.'}</p>
                <div className="floor-conf"><span className="floor-bar-track" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span><span className="tnum">{pct}% confident</span></div>
              </div>
            )}
          </span>
        </div>
      )}
      <div className="floor-chips" role="group" aria-label="Who answers the next message">
        <button type="button" className="floor-chip" aria-pressed={chips.everyone.pressed} onClick={() => arm(chips.everyone.pressed ? null : { mode: 'everyone' })}>Ask everyone</button>
        <span className="floor-chip-group">
          <button type="button" className="floor-chip" aria-pressed={chips.just.pressed} disabled={!members.length} onClick={() => arm(chips.just.pressed ? null : { mode: 'just', botId: chips.just.botId })}>{chips.just.label}</button>
          <button type="button" className="floor-chip floor-chip-more" aria-label="Choose which Bot" aria-expanded={picking} onClick={() => setPicking((v) => !v)}><Icon name="chevron" size={12} /></button>
          {picking && (
            <select className="floor-select" aria-label="Just this Bot" autoFocus value={chips.just.botId}
              onChange={(e) => { setJustId(e.target.value); setPicking(false); arm({ mode: 'just', botId: e.target.value }) }}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
        </span>
        <span className="floor-chip-group">
          <button type="button" className="floor-chip" aria-pressed={chips.discuss.pressed} onClick={() => arm(chips.discuss.pressed ? null : { mode: 'discuss', rounds: chips.discuss.rounds })}>{chips.discuss.label}</button>
          <select className="floor-select floor-rounds" aria-label="Discussion rounds" value={chips.discuss.rounds}
            onChange={(e) => { const n = clampRounds(Number(e.target.value)); setRounds(n); if (armed?.mode === 'discuss') arm({ mode: 'discuss', rounds: n }) }}>
            {Array.from({ length: MAX_DISCUSS_ROUNDS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? 'round' : 'rounds'}</option>)}
          </select>
        </span>
        <span className="spacer" />
        {running && (
          <button type="button" className="btn danger sm" onClick={() => api.stopCrew(crew.id).catch((e) => setErr(errText(e)))}><Icon name="stop" size={14} /> Stop</button>
        )}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}
