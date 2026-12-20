import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errText } from '../../../api'
import { nameForId, useApp } from '../../../context'
import { Banner, Button, EmptyState, MenuTrigger, Tabs, Tip } from '../../../ui'
import { usePoll } from '../../coding/hooks'
import { TermView } from '../../coding/TermView'
import { quoteTerm } from './reviewComments'
import { SessionTerm } from '../CodeLog'
import { SessionLog, peekShell, pickTerminal, takeShell } from './sessionLog'
import { codeApi } from '../api'
import type { TabCtx } from './index'
import { ConfirmRun } from './ConfirmRun'
import { viewApi, type ScriptInfo, type ShellInfo } from './viewApi'
import './view.css'

const SESSION = 'session'
const noop = () => {}

/** One owner terminal: the live socket, typing always allowed (it is the owner's own shell; no card). Exit is shown by the strip's poll. */
function Shell({ sessionId, sh, bot, onClose, onAgain, onHand }: { sessionId: string; sh: ShellInfo; bot: { id: string; name: string }; onClose: () => void; onAgain?: () => void; onHand: (on: boolean) => void }) {
  const handed = !!sh.bots?.includes(bot.id)
  const load = useCallback((after: number) => viewApi.shellTerm(sessionId, sh.id, after), [sessionId, sh.id])
  const open = useCallback(() => viewApi.shellSocket(sessionId, sh.id), [sessionId, sh.id])
  return (
    <div className="tv-pane" data-testid="code-shell" data-live={sh.live || undefined}>
      {sh.machineLabel && <div className="tv-where" data-testid="code-shell-where" title="This shell runs on that computer, in the session's folder">{sh.machineLabel}{sh.cwd ? `: ${sh.cwd}` : ''}</div>}
      {(sh.live || handed) && (
        <div className="tv-where" data-testid="code-shell-hand">
          {handed ? `${bot.name} can read this terminal and type into it.` : sh.claude ? 'Claude Code is running here. Only you can use this terminal until you hand it to a Bot.' : `Only you can use this terminal. Hand it to ${bot.name} to let it watch and run commands here.`}
          <Button size="sm" variant={handed ? 'ghost' : 'secondary'} data-testid="code-shell-hand-btn" onClick={() => onHand(!handed)}>{handed ? 'Take back' : `Hand to ${bot.name}`}</Button>
        </div>
      )}
      <TermView key={sh.id} load={load} open={open} onData={sh.live ? noop : undefined} onResize={noop} surface onQuote={quoteTerm(sessionId)} />
      {!sh.live && (
        <div className="tv-exit" role="status">
          <span>{sh.exitCode === 0 ? 'Finished.' : sh.exitCode === null ? 'Stopped.' : `Exited with code ${sh.exitCode}.`}</span>
          {onAgain && <Button size="sm" variant="secondary" icon="play" onClick={onAgain}>Run again</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      )}
    </div>
  )
}

/**
 * Terminal view of the coding tab. "Session" is the engine's own terminal: the owner can always type into it (a phone only watches; the server refuses its keys).
 * Every other tab is an owner shell in the session worktree (or a package.json script run there): owner-only on the server, never reachable by a Bot.
 */
export default function TerminalView({ session }: TabCtx) {
  const id = session.id
  const app = useApp()
  const [active, setActive] = useState(() => peekShell(id) ?? SESSION) // opened by "Run project script": show that run, not the session
  const [kind, setKind] = useState<'log' | 'pty' | undefined>()
  useEffect(() => { setKind(undefined); void codeApi.term(id, 0).then((p) => setKind(p.source), () => setKind('pty')) }, [id])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shells = usePoll(() => viewApi.shells(id), 2000, id)
  const scripts = usePoll(() => viewApi.scripts(id), null, id)
  const denied = shells.err !== null && /only the home device/i.test(shells.err)
  const list = shells.data ?? []
  // Back to Session when the shown terminal is gone. Only one that a list has shown: a just-started terminal can be missing from a poll that was already in flight.
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!shells.data) return
    const ids = shells.data.map((x) => x.id)
    for (const x of ids) seen.current.add(x)
    const want = peekShell(id)
    if (want && ids.includes(want)) takeShell(id)
    const next = pickTerminal(SESSION, ids, want, active)
    // The shown one is gone only if a list has shown it before: a just-started terminal can be missing from a poll that was already in flight.
    if (next !== active && (want || seen.current.has(active))) setActive(next)
  }, [active, shells.data, id])
  const [confirm, setConfirm] = useState<string | null>(null)
  const ask = async (name: string) => { await scripts.reload(); setConfirm(name) } // read fresh: what the sheet shows is what package.json says now
  const start = async (script?: ScriptInfo) => {
    setBusy(true); setErr(null)
    try { const s = await viewApi.startShell(id, script ? { script: script.name, command: script.command } : {}); setConfirm(null); await shells.reload(); setActive(s.id) } catch (e) { setErr(e instanceof ApiError && e.status === 409 ? errText(e) : errText(e)) } finally { setBusy(false) }
  }
  const close = async (sid: string) => {
    try { await viewApi.closeShell(id, sid) } catch (e) { setErr(errText(e)) }
    setActive(SESSION); void shells.reload()
  }
  const cur = list.find((s) => s.id === active)
  const items = (scripts.data?.scripts ?? []).map((s) => ({ label: s.name, icon: 'play' as const, onSelect: () => void ask(s.name) }))
  return (
    <div className="tv" data-testid="code-terminal">
      <div className="tv-bar">
        <Tabs label="Terminals" value={active} onChange={setActive} tabs={[{ value: SESSION, label: 'Session' }, ...list.map((s) => ({ value: s.id, label: s.title }))]} />
        <span className="grow" />
        {!denied && <Tip label="New terminal in the worktree"><Button size="sm" variant="ghost" icon="plus" aria-label="New terminal" disabled={busy} onClick={() => void start()} /></Tip>}
        {!denied && (
          <MenuTrigger label="Run a project script" items={items.length ? items : [{ label: scripts.err ? 'Could not read package.json' : 'No scripts in package.json', disabled: true, onSelect: noop }]}>
            {(p) => <Button {...p} size="sm" variant="ghost" icon="code">Scripts</Button>}
          </MenuTrigger>
        )}
        {cur && <Tip label="Close this terminal"><Button size="sm" variant="ghost" icon="x" aria-label="Close terminal" onClick={() => void close(cur.id)} /></Tip>}
      </div>
      {confirm && scripts.data && scripts.data.scripts.find((x) => x.name === confirm) && <ConfirmRun info={scripts.data} script={scripts.data.scripts.find((x) => x.name === confirm)!} busy={busy} onClose={() => setConfirm(null)} onRun={() => void start(scripts.data!.scripts.find((x) => x.name === confirm))} />}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {denied && active !== SESSION ? <EmptyState title="Terminals are for the home device" desc="A paired phone can watch the session terminal only." />
        : active === SESSION || !cur ? (
          <div className="tv-pane" data-testid="code-term-view">
            {kind === 'log' ? <SessionLog load={(after) => codeApi.term(id, after)} /> : kind === 'pty' ? <SessionTerm id={id} agentId={session.agentId} live={session.live} typing surface load={(after) => codeApi.term(id, after)} /> : null}
          </div>
        ) : <Shell sessionId={id} sh={cur} bot={{ id: session.agentId, name: nameForId(app.agents, app.crews.crews, session.agentId) }} onHand={(on) => void (on ? viewApi.handShell(id, cur.id, session.agentId) : viewApi.takeBackShell(id, cur.id, session.agentId)).then(() => shells.reload()).catch((e) => setErr(errText(e)))} onClose={() => void close(cur.id)} onAgain={cur.script ? () => void ask(cur.script!) : undefined} />}
    </div>
  )
}
