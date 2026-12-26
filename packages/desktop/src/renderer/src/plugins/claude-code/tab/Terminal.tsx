import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errText } from '../../../api'
import { nameForId, useApp } from '../../../context'
import { askConfirm, Banner, Button, EmptyState, MenuTrigger, Tabs, Tip } from '../../../ui'
import { usePoll } from '../../coding/hooks'
import type { TermCmd } from '../../coding/termKeys'
import { TermPane } from './TermPane'
import { addSplit, cycle, flat, groupLabel, groupOf, reconcile, shellLabel, type Group } from './termGroups'
import { SessionTerm } from '../CodeLog'
import { SessionLog, peekShell, pickTerminal, takeShell } from './sessionLog'
import { codeApi } from '../api'
import type { TabCtx } from './index'
import { ConfirmRun } from './ConfirmRun'
import { viewApi, type ScriptInfo, type ShellInfo } from './viewApi'
import { t } from '../../../../../shared/i18n'
import './view.css'

const SESSION = 'session'
const noop = () => {}
const layouts = new Map<string, Group[]>() // session id -> its split layout, kept while the tab remounts

/** One owner terminal: the live socket, typing always allowed (it is the owner's own shell; no card). Exit is shown by the strip's poll. */
function Shell({ sessionId, sh, bot, onClose, onAgain, onHand, onCmd, onRestart, docked, focus }: { sessionId: string; /** In the ⌘J dock: no hand-over offer unless a Bot already holds it. */ docked?: boolean; /** The owner just chose this one: give it the keyboard. */ focus?: boolean; sh: ShellInfo; /** Called once when the owner opens a terminal that was restored from disk. */ onRestart?: () => void; bot: { id: string; name: string }; onClose: () => void; onAgain?: () => void; onHand: (on: boolean) => void; onCmd: (c: TermCmd) => boolean }) {
  const handed = !!sh.bots?.includes(bot.id)
  const load = useCallback((after: number) => viewApi.shellTerm(sessionId, sh.id, after), [sessionId, sh.id])
  const open = useCallback(() => viewApi.shellSocket(sessionId, sh.id), [sessionId, sh.id])
  const asked = useRef<string | null>(null)
  useEffect(() => { if (sh.restored && !sh.readOnly && sh.kind === 'shell' && asked.current !== sh.id) { asked.current = sh.id; onRestart?.() } }, [sh.restored, sh.readOnly, sh.kind, sh.id]) // eslint-disable-line react-hooks/exhaustive-deps -- once per opened terminal; never at boot
  return (
    <div className="tv-pane" data-testid="code-shell" data-live={sh.live || undefined}>
      {sh.machineLabel && <div className="tv-where" data-testid="code-shell-where" title={t('This shell runs on that computer, in the session\'s folder')}>{sh.machineLabel}{sh.cwd ? `: ${sh.cwd}` : ''}</div>}
      {sh.readOnly && <div className="tv-where" data-testid="code-shell-readonly">{t('Shared with this device to watch. Typing is off.')}</div>}
      {((sh.live && !docked) || handed) && !sh.readOnly && (
        <div className="tv-where" data-testid="code-shell-hand">
          {handed ? `${bot.name} can read this terminal and type into it.` : sh.claude ? t('Claude Code is running here. Only you can use this terminal until you hand it to a Bot.') : `Only you can use this terminal. Hand it to ${bot.name} to let it watch and run commands here.`}
          <Button size="sm" variant={handed ? 'ghost' : 'secondary'} data-testid="code-shell-hand-btn" onClick={() => onHand(!handed)}>{handed ? t('Take back') : `Hand to ${bot.name}`}</Button>
        </div>
      )}
      <TermPane key={`${sh.id}:${sh.restored ? 'r' : ''}`} label={shellLabel(sh)} sessionId={sessionId} cwd={sh.cwd} load={load} open={open} onData={sh.live && !sh.readOnly ? noop : undefined} onResize={sh.readOnly ? undefined : noop} onCmd={onCmd} autoFocus={focus} />
      {!sh.live && (
        <div className="tv-exit" role="status">
          <span>{sh.restored && sh.kind === 'shell' && !sh.readOnly ? t('Restarting this terminal…') : sh.exitCode === 0 ? t('Finished.') : sh.exitCode === null ? t('Stopped.') : `Exited with code ${sh.exitCode}.`}</span>
          {onAgain && <Button size="sm" variant="secondary" icon="play" onClick={onAgain}>{t('Run again')}</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button>
        </div>
      )}
    </div>
  )
}

/**
 * Terminal view of the coding tab. "Session" is the engine's own terminal: the owner can always type into it (a phone only watches; the server refuses its keys).
 * Every other tab is an owner shell in the session worktree (or a package.json script run there): owner-only on the server, never reachable by a Bot.
 */
/** The ⌘J dock is this same view without the Session terminal and scripts: the same shells and split layout. */
export interface DockHost { /** The shell to show first. */ first: string; onStarted(id: string): void; /** The last shell is gone. */ onEmpty(): void }

export default function TerminalView({ session, dock }: TabCtx & { dock?: DockHost }) {
  const id = session.id
  const app = useApp()
  const [active, setActive] = useState(() => dock?.first ?? peekShell(id) ?? SESSION) // opened by "Run project script": show that run, not the session
  const grab = useRef(!!dock)
  const [kind, setKind] = useState<'log' | 'pty' | undefined>()
  useEffect(() => { setKind(undefined); void codeApi.term(id, 0).then((p) => setKind(p.source), () => setKind('pty')) }, [id])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shells = usePoll(() => viewApi.shells(id), 2000, id)
  const scripts = usePoll(() => viewApi.scripts(id), null, id)
  const denied = shells.err !== null && /only the home device/i.test(shells.err)
  const list = shells.data ?? []
  const watch = list.some((x) => x.readOnly) // shared read-only: no new, split, close or scripts
  // Back to Session when the shown terminal is gone. Only one that a list has shown: a just-started terminal can be missing from a poll that was already in flight.
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!shells.data) return
    const ids = shells.data.map((x) => x.id)
    for (const x of ids) seen.current.add(x)
    const want = dock ? undefined : peekShell(id)
    if (want && ids.includes(want)) takeShell(id)
    const next = pickTerminal(dock ? ids[0] ?? SESSION : SESSION, ids, want, active)
    // The shown one is gone only if a list has shown it before: a just-started terminal can be missing from a poll that was already in flight.
    if (next !== active && (want || seen.current.has(active))) setActive(next)
  }, [active, shells.data, id])
  const [confirm, setConfirm] = useState<string | null>(null)
  const ask = async (name: string) => { await scripts.reload(); setConfirm(name) } // read fresh: what the sheet shows is what package.json says now
  const [groups, setGroups] = useState<Group[]>(() => layouts.get(id) ?? [])
  useEffect(() => { if (shells.data) setGroups((g) => { const next = reconcile(layouts.get(id) ?? g, shells.data!.map((x) => x.id)); layouts.set(id, next); return next }) }, [shells.data, id]) // from `layouts`: the dock and the panel view share one
  const start = async (script?: ScriptInfo, split?: Group['dir']) => {
    setBusy(true); setErr(null)
    try {
      const s = await viewApi.startShell(id, script ? { script: script.name, command: script.command } : {})
      setConfirm(null)
      dock?.onStarted(s.id)
      grab.current = true
      if (split && active !== SESSION) setGroups((g) => { const next = addSplit(reconcile(g, [...flat(g), s.id]), active, s.id, split); layouts.set(id, next); return next })
      await shells.reload(); setActive(s.id)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const close = async (sid: string, ask = true) => {
    const sh = list.find((x) => x.id === sid)
    if (ask && sh?.live && app.settings.terminalConfirmClose && !(await askConfirm({ title: t('Close this terminal?'), body: 'This stops the running process and clears its history.', confirmLabel: t('Close'), danger: true }))) return
    try { await viewApi.closeShell(id, sid) } catch (e) { setErr(errText(e)) }
    const order = flat(groups).filter((x) => x !== sid)
    if (sid === active) pick(order[0] ?? SESSION)
    void shells.reload()
  }
  const pick = (sid: string) => { grab.current = true; setActive(sid) }
  const cmd = (c: TermCmd): boolean => {
    grab.current = true
    if (c === 'new') void start()
    else if (c === 'split' || c === 'stack') void start(undefined, c === 'split' ? 'side' : 'stack')
    else if (c === 'close') { if (active !== SESSION) void close(active) }
    else setActive((a) => cycle(flat(groups), a, c === 'next' ? 1 : -1))
    return true
  }
  const ended = list.filter((x) => x.kind === 'shell' && !x.live && x.exitCode !== null).map((x) => x.id).join(',')
  useEffect(() => { // a shell that exits on its own prints [terminal] Process exited, then its tab goes (T3)
    if (!ended) return
    const t = setTimeout(() => { for (const sid of ended.split(',')) void close(sid, false) }, 1500)
    return () => clearTimeout(t)
  }, [ended]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = list.find((s) => s.id === active)
  useEffect(() => { if (dock && shells.data && !shells.data.length && seen.current.size) dock.onEmpty() }, [shells.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = (scripts.data?.scripts ?? []).map((s) => ({ label: s.name, icon: 'play' as const, onSelect: () => void ask(s.name) }))
  return (
    <div className="tv" data-testid="code-terminal">
      <div className="tv-bar">
        {!dock && <Tabs label={t('Terminals')} value={active} onChange={setActive} tabs={[{ value: SESSION, label: t('Session') }, ...list.map((s) => ({ value: s.id, label: shellLabel(s) }))]} />}
        <span className="grow" />
        {!denied && !watch && <Tip label={t('New terminal in the worktree')}><Button size="sm" variant="ghost" icon="plus" aria-label={t('New terminal')} disabled={busy} onClick={() => void start()} /></Tip>}
        {!dock && !denied && !watch && (
          <MenuTrigger label={t('Run a project script')} items={items.length ? items : [{ label: scripts.err ? 'Could not read package.json' : 'No scripts in package.json', disabled: true, onSelect: noop }]}>
            {(p) => <Button {...p} size="sm" variant="ghost" icon="code">{t('Scripts')}</Button>}
          </MenuTrigger>
        )}
        {cur && cur.kind === 'shell' && cur.live && !denied && !watch && (
          <>
            <Tip label={t('Split side by side (⌘D)')}><Button size="sm" variant="ghost" icon="panel" aria-label={t('Split terminal side by side')} disabled={busy || (groupOf(groups, cur.id)?.ids.length ?? 1) >= 4} onClick={() => cmd('split')} /></Tip>
            <Tip label={t('Split stacked (⌘⇧D)')}><Button size="sm" variant="ghost" icon="collapse" aria-label={t('Split terminal stacked')} disabled={busy || (groupOf(groups, cur.id)?.ids.length ?? 1) >= 4} onClick={() => cmd('stack')} /></Tip>
          </>
        )}
        {cur && !watch && <Tip label={t('Close this terminal')}><Button size="sm" variant="ghost" icon="x" aria-label={t('Close terminal')} onClick={() => void close(cur.id)} /></Tip>}
      </div>
      {confirm && scripts.data && scripts.data.scripts.find((x) => x.name === confirm) && <ConfirmRun info={scripts.data} script={scripts.data.scripts.find((x) => x.name === confirm)!} busy={busy} onClose={() => setConfirm(null)} onRun={() => void start(scripts.data!.scripts.find((x) => x.name === confirm))} />}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="tm-body">
        {denied && active !== SESSION ? <EmptyState title={t('Terminals are for the home device')} desc={t('A paired phone can watch the session terminal only.')} />
          : dock && !cur ? null : active === SESSION || !cur ? (
            <div className="tv-pane" data-testid="code-term-view">
              {kind === 'log' ? <SessionLog load={(after) => codeApi.term(id, after)} /> : kind === 'pty' ? <SessionTerm id={id} agentId={session.agentId} live={session.live} typing surface load={(after) => codeApi.term(id, after)} /> : null}
            </div>
          ) : (
            <div className="tm-split" data-dir={groupOf(groups, cur.id)?.dir ?? 'side'} data-testid="term-group">
              {(groupOf(groups, cur.id)?.ids ?? [cur.id]).map((sid) => list.find((x) => x.id === sid)).filter((x): x is ShellInfo => !!x).map((sh) => (
                <div key={sh.id} className="tm-cell" data-active={sh.id === cur.id || undefined} onMouseDownCapture={() => { if (sh.id !== active) pick(sh.id) }}>
                  <Shell sessionId={id} sh={sh} docked={!!dock} focus={grab.current && sh.id === cur.id} bot={{ id: session.agentId, name: nameForId(app.agents, app.crews.crews, session.agentId) }} onCmd={cmd} onHand={(on) => void (on ? viewApi.handShell(id, sh.id, session.agentId) : viewApi.takeBackShell(id, sh.id, session.agentId)).then(() => shells.reload()).catch((e) => setErr(errText(e)))} onRestart={() => void viewApi.respawnShell(id, sh.id).then(() => shells.reload()).catch((e) => setErr(errText(e)))} onClose={() => void close(sh.id, false)} onAgain={sh.script ? () => void ask(sh.script!) : undefined} />
                </div>
              ))}
            </div>
          )}
        {list.length > 1 && !denied && (
          <nav className="tm-side" aria-label={t('Terminals')} data-testid="term-list">
            {groups.map((g, i) => (
              <div key={`${i}:${g.ids[0]}`} role="group" aria-label={groupLabel(g)}>
                <div className="tm-group">{groupLabel(g)}</div>
                {g.ids.map((sid) => list.find((x) => x.id === sid)).filter((x): x is ShellInfo => !!x).map((sh) => (
                  <Button key={sh.id} size="sm" variant="ghost" className="tm-row" aria-current={sh.id === active ? 'true' : undefined} onClick={() => pick(sh.id)}>
                    {sh.running && <span className="tm-run" role="img" aria-label={t('A process is running')} />}
                    <span className="truncate">{shellLabel(sh)}</span>
                  </Button>
                ))}
              </div>
            ))}
          </nav>
        )}
      </div>
    </div>
  )
}
