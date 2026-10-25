import { useCallback, useEffect, useRef, useState } from 'react'
import { terminalLabel, terminalsApi, type CodingTerminal } from '../../lib/code/api'
import { TermView } from './TermView'

/** One tab per coding session (any CLI). Detach hides the view; the session keeps running. Typing needs an explicit "Take control". */
export function CodingTerminals({ agentId }: { agentId: string }) {
  const [list, setList] = useState<CodingTerminal[]>([])
  const [pick, setPick] = useState('')
  const [detached, setDetached] = useState(false)
  const [control, setControl] = useState(false)
  const reload = useCallback(() => terminalsApi.list(agentId).then(setList).catch(() => {}), [agentId])
  useEffect(() => { setList([]); setPick(''); void reload(); const t = setInterval(() => void reload(), 3000); return () => clearInterval(t) }, [reload])
  const cur = list.find((t) => t.id === pick) ?? list[0]
  const id = cur?.id
  useEffect(() => { setControl(false); setDetached(false) }, [id])
  useEffect(() => { if (control && cur && !cur.live) setControl(false) }, [control, cur])
  const idRef = useRef(id)
  idRef.current = id
  const load = useCallback((after: number) => terminalsApi.term(idRef.current!, after), [id])
  const send = useCallback((d: string) => { void terminalsApi.input(idRef.current!, d).catch(() => {}) }, [])
  const size = useCallback((c: number, r: number) => { void terminalsApi.resize(idRef.current!, c, r).catch(() => {}) }, [])
  if (!cur) return <p className="hint" data-testid="term-empty">No terminal sessions</p>
  return (
    <div className="stack" data-testid="coding-terminals">
      <div className="row gap" role="tablist" aria-label="Terminal sessions" style={{ flexWrap: 'wrap' }}>
        {list.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === cur.id} className={`btn sm${t.id === cur.id ? ' active' : ''}`} title={terminalLabel(t)} onClick={() => setPick(t.id)}>
            <span className="truncate" style={{ maxWidth: 180 }}>{terminalLabel(t)}</span>
            {!t.live && <span className="hint"> · ended</span>}
          </button>
        ))}
      </div>
      <div className="row gap">
        <span className="hint grow">{cur.live ? (control ? 'You are typing into the session.' : 'Watching.') : 'Ended.'}</span>
        {cur.live && cur.interactive && !detached && <label className="row gap"><input type="checkbox" checked={control} onChange={(e) => setControl(e.target.checked)} /> Take control</label>}
        <button className="btn sm" aria-pressed={detached} onClick={() => setDetached((v) => !v)}>{detached ? 'Attach' : 'Detach'}</button>
      </div>
      {detached ? <p className="hint">Detached. The session keeps running.</p> : <div style={{ height: 320, display: 'flex' }}><TermView key={cur.id} load={load} onData={control ? send : undefined} onResize={cur.interactive ? size : undefined} /></div>}
    </div>
  )
}
