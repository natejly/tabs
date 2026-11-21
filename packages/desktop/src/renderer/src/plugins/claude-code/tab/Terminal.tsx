import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errText } from '../../../api'
import { Banner, Button, Dialog, EmptyState, MenuTrigger, Tabs, Tip } from '../../../ui'
import { usePoll } from '../../coding/hooks'
import { TermView } from '../../coding/TermView'
import { SessionTerm } from '../CodeLog'
import { codeApi } from '../api'
import type { TabCtx } from './index'
import { viewApi, type ScriptInfo, type Scripts, type ShellInfo } from './viewApi'
import './view.css'

const SESSION = 'session'
const noop = () => {}

/** The sheet every script run goes through: what will run (the package manager's real path, the script and its pre/post hooks) and a red warning for package-manager files the agent changed. */
function ConfirmRun({ info, script, busy, onRun, onClose }: { info: Scripts; script: ScriptInfo; busy: boolean; onRun: () => void; onClose: () => void }) {
  const hooks = [script.pre && { label: `pre${script.name}`, body: script.pre }, script.post && { label: `post${script.name}`, body: script.post }].filter(Boolean) as { label: string; body: string }[]
  return (
    <Dialog title={`Run ${script.name}?`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={info.changed.length ? 'danger' : 'primary'} icon="play" loading={busy} disabled={!info.pmPath} onClick={onRun}>Run</Button></>}>
      <div className="tv-confirm" data-testid="script-confirm">
        {info.changed.length > 0 && <Banner kind="error">The agent changed {info.changed.join(', ')} since this session started. These files decide what runs, so read the script before you run it.</Banner>}
        {!info.baseKnown && <p className="hint">Could not compare with the session's starting point, so changes to package.json, .npmrc and the lockfiles are not flagged.</p>}
        {info.pmError && <Banner kind="error">{info.pmError}</Banner>}
        <p className="tv-cmd">{info.pmPath ?? info.pm} run {script.name}</p>
        <p className="hint">This runs the project's own code on your Mac, in the session's worktree, as you.</p>
        <p className="hint">{script.name}</p>
        <pre className="tv-body">{script.command}</pre>
        {hooks.map((h) => <div key={h.label}><p className="hint">{h.label} also runs {h.label.startsWith('pre') ? 'first' : 'after'}</p><pre className="tv-body">{h.body}</pre></div>)}
      </div>
    </Dialog>
  )
}

/** One owner terminal: the live socket, typing always allowed (it is the owner's own shell; no card). Exit is shown by the strip's poll. */
function Shell({ sessionId, sh, onClose, onAgain }: { sessionId: string; sh: ShellInfo; onClose: () => void; onAgain?: () => void }) {
  const load = useCallback((after: number) => viewApi.shellTerm(sessionId, sh.id, after), [sessionId, sh.id])
  const open = useCallback(() => viewApi.shellSocket(sessionId, sh.id), [sessionId, sh.id])
  return (
    <div className="tv-pane" data-testid="code-shell" data-live={sh.live || undefined}>
      <TermView key={sh.id} load={load} open={open} onData={sh.live ? noop : undefined} onResize={noop} surface />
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
  const [active, setActive] = useState(SESSION)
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
    for (const x of shells.data) seen.current.add(x.id)
    if (active !== SESSION && seen.current.has(active) && !shells.data.some((x) => x.id === active)) setActive(SESSION)
  }, [active, shells.data])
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
            <SessionTerm id={id} agentId={session.agentId} live={session.live} typing surface load={(after) => codeApi.term(id, after)} />
          </div>
        ) : <Shell sessionId={id} sh={cur} onClose={() => void close(cur.id)} onAgain={cur.script ? () => void ask(cur.script!) : undefined} />}
    </div>
  )
}
