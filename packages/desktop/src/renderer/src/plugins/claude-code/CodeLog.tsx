import { controlOf } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { Banner, Button, Spinner } from '../../ui'
import { terminalsApi } from '../coding/api'
import { usePanelOpen, usePoll } from '../coding/hooks'
import { TermView, type TermPage } from '../coding/TermView'
import { codeApi } from './api'
import { tabApi } from './tab/api'

/** The session's pty: live websocket + typing when it is an interactive terminal, else the polled read-only scrollback. */
export function SessionTerm({ id, agentId, live, load, typing = true, surface }: { id: string; agentId: string; live: boolean; load: (after: number) => Promise<TermPage>; /** Keys reach the pty (false = watching: the server refuses them too unless the owner drives). */ typing?: boolean; surface?: boolean }) {
  const [interactive, setInteractive] = useState(false)
  useEffect(() => { void terminalsApi.list(agentId).then((l) => setInteractive(!!l.find((t) => t.id === id)?.interactive)).catch(() => {}) }, [id, agentId, live])
  const open = useCallback(() => terminalsApi.socket(id), [id])
  const send = useCallback((d: string) => { void terminalsApi.input(id, d).catch(() => {}) }, [id])
  const size = useCallback((c: number, r: number) => { void terminalsApi.resize(id, c, r).catch(() => {}) }, [id])
  return <TermView key={String(interactive)} load={load} open={interactive ? open : undefined} onData={live && interactive && typing ? send : undefined} onResize={interactive ? size : undefined} surface={surface} />
}

/** A terminal session's output (a coding CLI that is not a Claude Code run): the polled scrollback, read only. */
export function TerminalLog({ id }: { id: string }) {
  usePanelOpen()
  return <div className="code-page"><TermView load={(after) => terminalsApi.term(id, after)} /></div>
}

/** A task's terminal (or event log once it ended), opened from the card into the side viewer. Closing the tab never stops the session. */
export function CodeLog({ id }: { id: string }) {
  usePanelOpen()
  const { data: s, err, reload } = usePoll(() => codeApi.session(id), 3000, id)
  const load = useCallback((after: number) => codeApi.term(id, after), [id])
  if (!s) return <div className="code-page">{err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <Spinner label="Loading…" />}</div>
  const driving = controlOf(s).holder === 'owner'
  return (
    <div className="code-page">
      {s.live && !driving && (
        <div className="row gap"><span className="hint grow">A Bot is driving this session. Take over to type.</span><Button size="sm" variant="primary" onClick={() => void tabApi.take(id).then(() => reload()).catch(() => {})}>Take over</Button></div>
      )}
      <SessionTerm id={id} agentId={s.agentId} live={s.live} load={load} typing={driving} />
    </div>
  )
}
