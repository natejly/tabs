import type { Crew, FloorTestResponse } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../api'
import { botStyleOf } from '../lib/botColor'
import { costLine, planLabel, planNote, rowBadge, rowStatus, TEST_PRESETS } from '../lib/floor'
import { Field } from '../ui'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { useApp } from '../context'

/** Dry run of the floor manager: who would answer this message. Nothing runs and no Bot answers. */
export function CrewTestFloor({ crew }: { crew: Crew }) {
  const { agents } = useApp()
  const [message, setMessage] = useState('')
  const [res, setRes] = useState<FloorTestResponse | null>(null)
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async () => {
    setBusy(true); setErr(null)
    try { setRes(await api.testFloor(crew.id, message.trim())); setStale(false) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const cost = res && costLine(res)
  return (
    <fieldset className="floor-test">
      <legend>Test the floor</legend>
      <span className="hint">{crew.name} · nothing runs, no Bot answers</span>
      <Field label="Sample message">{(fid) => <textarea id={fid} rows={2} maxLength={500} value={message} onChange={(e) => { setMessage(e.target.value); setStale(!!res) }} />}</Field>
      <div className="floor-presets" role="group" aria-label="Sample messages">
        {TEST_PRESETS.map((p) => <button key={p.label} type="button" className="floor-chip" aria-pressed={message === p.text} onClick={() => { setMessage(p.text); setStale(!!res) }}>{p.label}</button>)}
      </div>
      <div><button type="button" className="btn" disabled={busy || !message.trim()} aria-busy={busy} onClick={() => void run()}>Test the floor</button></div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {res && cost && (
        <div className="floor-result" aria-live="polite">
          <h3 className="floor-result-h">Who would answer?</h3>
          <div className="floor-plan"><strong>{planLabel(res)}</strong>{stale && <span className="hint"> Out of date: the message changed.</span>}</div>
          <p className="hint">{planNote(res)}</p>
          {res.skipped && <p className="hint">{res.skipped}</p>}
          <ol className="floor-rows">
            {res.rows.map((r) => {
              const bot = agents.find((a) => a.id === r.id)
              const pct = Math.round(r.confidence * 100)
              return (
                <li key={r.id} className={`floor-row bot-scope${r.takesPart ? '' : ' off'}`} style={botStyleOf(bot ?? { id: r.id }) as React.CSSProperties}>
                  <BotCrewmate agent={bot ?? { id: r.id, name: r.name }} mood="idle" size={28} still />
                  <div className="floor-row-body">
                    <div className="floor-row-top"><strong>{r.name}</strong><span className="floor-badge">{rowBadge(res, r)}</span><span className="hint">{rowStatus(r)}</span></div>
                    {r.reason && <div className="hint">{r.reason}</div>}
                    {r.picked && r.focus && <div className="floor-focus">Focus: {r.focus}</div>}
                  </div>
                  <div className="floor-conf">
                    <span className="floor-bar-track" role="img" aria-label={`${pct}% confident; the line is ${Math.round(res.line * 100)}%`}>
                      <span style={{ width: `${pct}%` }} /><i className="floor-line" style={{ left: `${res.line * 100}%` }} />
                    </span>
                    <span className="tnum">{pct}%</span>
                  </div>
                </li>
              )
            })}
          </ol>
          <p className="hint">The line on each bar is {Math.round(res.line * 100)}%. A Bot has to reach it to be picked.</p>
          <div className="floor-cost"><strong>{cost.title}</strong><span className="hint">{cost.sub}</span><span className="hint">Estimate. The real call runs on the Background model.</span></div>
        </div>
      )}
    </fieldset>
  )
}
