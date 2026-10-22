import type { CodeSession } from '@grokbot/protocol'
import { useEffect, useMemo, useState, type ComponentType } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi } from '../../lib/code/api'
import { syncCodeDock, type CodeDockDeps } from '../../lib/code/dock'
import { codeStore } from '../../lib/code/store'
import { useCode, useVisible } from './hooks'
import { ReposSettings } from './ReposSettings'

/** Quick steer in the dock popover: one line, Enter sends. */
function SteerBox({ id }: { id: string }) {
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const send = async () => {
    const t = text.trim()
    if (!t) return
    try { await codeApi.steer(id, t, 'now'); setText(''); setErr(null) } catch (e) { setErr(errText(e)) }
  }
  return (
    <div className="stack gap-1">
      <div className="row gap">
        <input className="grow" aria-label="Steer this session" placeholder="Steer: tell it what to change" value={text} maxLength={4000}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send() } }} />
        <button type="button" className="btn sm" disabled={!text.trim()} onClick={() => void send()}>Steer</button>
      </div>
      {err && <span className="error-text" role="alert">{err}</span>}
    </div>
  )
}

/** Mirrors the live Claude Code sessions into the dock (lib/dock.ts). Renders nothing. Polls the list only while the summary says something is live. */
export function CodeDockHost() {
  const { openBeside } = useApp()
  const { summary } = useCode()
  const visible = useVisible()
  const [list, setList] = useState<CodeSession[]>([])
  const active = (summary?.active ?? 0) > 0
  useEffect(() => {
    if (!active || !visible) { if (!active) setList([]); return }
    let on = true
    const load = () => void codeApi.sessions().then((l) => on && setList(l)).catch(() => {})
    load()
    const t = setInterval(load, 2000)
    return () => { on = false; clearInterval(t) }
  }, [active, visible])
  const deps = useMemo<CodeDockDeps>(() => {
    const details = new Map<string, ComponentType>()
    return {
      open: (s) => openBeside({ type: 'code', id: s.id, title: s.title }, s.agentId),
      stop: (id) => void codeApi.stop(id).then(() => codeStore.refresh()).catch(() => {}),
      Detail: (id) => details.get(id) ?? (details.set(id, () => <SteerBox id={id} />), details.get(id)!),
      Settings: ReposSettings,
    }
  }, [openBeside])
  useEffect(() => { syncCodeDock(list, deps) }, [list, deps])
  useEffect(() => () => syncCodeDock([], deps), [deps])
  return null
}
