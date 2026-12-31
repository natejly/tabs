import { canMergeBack, codeBotsOf, engineLabel, type CodeSession } from '@tabs/protocol'
import { ACTION_ICON } from './runAction'
import { MachineLoad } from '../../../components/HostPressure'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { emit, on } from '../../../lib/bus'
import { itemFor, openItem } from '../../../lib/stage'
import { Banner, Button, Dialog, MenuTrigger, Select, Skeleton, Tip, type MenuEntry, type SelectOption } from '../../../ui'
import { Combobox } from '../../../ui/Select' // the new one: grouped SelectOption rows, not the legacy string list
import { useApp } from '../../../context'
import { codeApi } from '../api'
import { prsOf } from './prState'
import { nativeOpen } from '../nativeApp'
import { openNative } from '../openNative'
import { useFilesHere, useHereCheck } from '../useCodeMachines'
import { tabApi } from './api'
import { handChoices, splitLineage } from './orchestration'
import { previewLabel } from '../../../../../shared/previewUrl'
import { usePoll } from '../../coding/hooks'
import { gitPr, gitPush, gitState } from './gitCommands'
import { sessionReads } from './readCache'
import { CommitSheet, final } from './CommitSheet'
import { SessionRepos } from './SessionRepos'
import { ConfirmRun } from './ConfirmRun'
import { wantShell } from './sessionLog'
import { forkAndOpen, openSession } from './Handoff'
import { SideRows } from './SideChat'
import { detailsApi, viewApi, type ProjectAction, type ServerPort } from './viewApi'
import { CcDetails, CcUsage } from './CcDetails'
import { BoundLimits } from '../../../components/BoundLimits'
import { CodexUsage } from '../../codex-cli/CodexUsage'
import { isActive } from '../sessions/active'
import { useEndSessions } from '../sessions/EndSessions'
import { isClaude, taskLive } from './claude'
import { Tasks } from './Tasks'
import { PullRequests } from './PullRequests'
import { LinkedIssues } from './LinkedIssues'
import { GoalSection } from './GoalSection'
import { AutomationsSection } from './AutomationsSection'
import { t } from '../../../../../shared/i18n'
import './details.css'
import './view.css'
import '../../../components/planbars.css'

/*
 * The session tab's Details panel. See THIRD_PARTY_NOTICES.md.
 * A 280px card of sections split by hairlines, h-8 13px rows with 16px icons, split buttons (primary + chevron half), a Servers list paged by 4, a collapsed Lineage row.
 * Translated to Tabs tokens and icons; the data comes from the plugin's own routes (routes.details.ts).
 */
const SERVER_PAGE = 4
const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const PANEL_KEY = 'boathouse.cc.details'

/** Open unless the owner closed it (their choice is saved). Whether the frame has room for it beside the transcript is the tab's layout rule (DETAILS_MIN), not the window's: a 1000px window with a roomy tab still shows it. */
export const detailsOpen = (): boolean => { try { return localStorage.getItem(PANEL_KEY) === '1' } catch { return false } } // closed until the owner opens it
export const setDetailsOpen = (on: boolean): void => { try { localStorage.setItem(PANEL_KEY, on ? '1' : '0') } catch { /* no storage: it just starts closed next time */ } }

const GithubMark = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" style={{ flex: 'none' }}><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>

/** A section: hairline above every one but the first, a heading only when it has one. A section with no rows renders nothing. */
function Section({ title, label, children, actions }: { title?: string; label: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="dp-sec" aria-label={title ? undefined : label} aria-labelledby={title ? `dp-h-${label}` : undefined}>
      {title && <div className="dp-head"><h3 id={`dp-h-${label}`}>{title}</h3>{actions}</div>}
      {children}
    </section>
  )
}

const detailsReads = sessionReads<Awaited<ReturnType<typeof detailsApi.get>>>(), gitReads = sessionReads<Awaited<ReturnType<typeof gitState>>>(), lineageReads = sessionReads<Awaited<ReturnType<typeof detailsApi.lineage>>>() // the panel reopens with what it last showed, then refreshes

export function DetailsPanel({ children, views, s, devMode, onView, goal, onGoal, goalBusy }: { children?: ReactNode; /** The buttons that open this session's views. */ views?: ReactNode; s: CodeSession; devMode: boolean; onView(view: 'diff' | 'files' | 'terminal'): void; /** The goal as the tab shows it (the owner's change at once, then the server's). */ goal?: CodeSession['goal']; onGoal(text: string | null): Promise<boolean>; goalBusy: boolean }) {
  const id = s.id
  const det = usePoll(() => detailsApi.get(id), 60_000, id, { store: detailsReads }) // git changes arrive as `code:git` (the server watches); the slow poll only covers a missed event
  const git = usePoll(() => gitState(id).catch(() => null), 60_000, id, { store: gitReads })
  const ports = usePoll(() => detailsApi.ports(id).catch(() => [] as ServerPort[]), 3000, id) // polled only while this panel is mounted: the server scans nothing otherwise
  const lineage = usePoll(() => detailsApi.lineage(id).catch(() => []), 10_000, id, { store: lineageReads })
  const scripts = usePoll(() => (devMode ? viewApi.scripts(id) : Promise.resolve(null)), null, `${id}:${devMode}`)
  const actions = usePoll(() => viewApi.actions(id).catch(() => null), 4000, id) // .tabs/project.json, and the servers its actions started
  const [runAct, setRunAct] = useState<ProjectAction | null>(null)
  const opened = useRef(new Set<string>())
  useEffect(() => { // a dev-server action that printed its URL opens in the in-app browser, once per server
    for (const l of actions.data?.live ?? []) {
      const key = `${id}:${l.id}:${l.previewUrl}`
      if (!opened.current.has(key) && actions.data?.actions.find((a) => a.id === l.id)?.autoOpenPreview) { opened.current.add(key); openItem(itemFor({ type: 'preview', id: l.previewUrl, kind: 'url', title: previewLabel(l.previewUrl) }, s.agentId)) }
    }
  }, [actions.data]) // eslint-disable-line react-hooks/exhaustive-deps -- opens by what the poll says
  const refresh = () => { void det.reload(); void git.reload(); void ports.reload(); void lineage.reload() }
  // What the session did (a turn ended, it moved folder or branch) changes what the panel shows.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = on('code:git', (e) => { if ((e as { sessionId?: string } | undefined)?.sessionId !== id) return; clearTimeout(t); t = setTimeout(() => { void det.reload(); void git.reload() }, 300) })
    return () => { off(); clearTimeout(t) }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps -- reloads are stable
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => on('code:branches', (e) => { // ⌘⌥B: focus the branch picker and open its list
    if ((e as { sessionId?: string } | undefined)?.sessionId !== id) return
    const el = panel.current?.querySelector<HTMLInputElement>('input[aria-label="Switch branch"]')
    el?.focus(); el?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  }), [id])
  useEffect(() => { refresh() }, [s.state, s.turns, s.cwd, s.branch, s.files.length]) // eslint-disable-line react-hooks/exhaustive-deps -- reloads are stable
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [more, setMore] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const d = det.data
  const { agents, routines } = useApp()
  const [bots, setBots] = useState<string[] | null>(null) // the server's answer to the last change, until the session is read again
  useEffect(() => setBots(null), [s.bots?.join(','), s.agentId]) // eslint-disable-line react-hooks/exhaustive-deps -- a fresh read of the session is the truth
  const shared = bots ?? codeBotsOf(s)
  const nameOf = (b: string) => agents.find((a) => a.id === b)?.name ?? b
  const choices = handChoices(agents, shared)
  const ender = useEndSessions(() => emit('code:update', { sessionId: id }))
  const [forkBusy, setForkBusy] = useState(false)
  const [forkErr, setForkErr] = useState<string | null>(null)
  const forkIt = async () => { setForkBusy(true); setForkErr(null); try { await forkAndOpen(s) } catch (e) { setForkErr(errText(e)) } finally { setForkBusy(false) } }
  const shareWith = async (what: 'add' | 'remove', b: string) => {
    setBusy(`bot-${b}`); setNote(null)
    try { setBots((await (what === 'add' ? tabApi.addBot(id, b) : tabApi.removeBot(id, b))).bots); emit('code:update', { sessionId: id }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(null) }
  }
  const stopHelper = async (hid: string) => { setBusy(`stop-${hid}`); setNote(null); try { await codeApi.stop(hid) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(null); void lineage.reload() } }
  const stopTask = async (tid: string) => { setNote(null); try { await tabApi.control(id, { op: 'stopTask', value: tid }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { emit('code:update', { sessionId: id }) } }
  const desk = typeof window !== 'undefined' ? window.desktop : undefined
  const filesHere = useFilesHere(s.machineId)
  const isHere = useHereCheck()
  const native = window.desktop?.coding ? nativeOpen(s, isHere(s)) : undefined

  const act = async (what: string, fn: () => Promise<string>) => {
    setBusy(what); setNote(null)
    try { setNote({ ok: true, text: await fn() }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(null); refresh(); emit('code:update', { sessionId: id }) }
  }
  const [sheet, setSheet] = useState(false)
  const gv = git.data
  const behind = gv?.behind ?? d?.behind // a session on another computer has no server-side git view: its Details carry the count
  const can = (k: 'commit' | 'push' | 'pr') => gv?.can[k]
  const nothingToDo = !!gv && gv.can.commit === 'Nothing to commit.' &&!!gv.can.push && !!gv.can.pr // a clean tree with nothing to push either: the sheet would only say so
  const gitItems: MenuEntry[] = [
    { label: t('Commit'), icon: 'check', desc: can('commit'), disabled: (!!can('commit') || !gv) && !s.taskRepos?.length, onSelect: () => setSheet(true) }, // a task folder of several repositories: the sheet picks which
    { label: behind ? `Pull (${behind} behind)` : 'Pull', icon: 'download', desc: (gv || d) && !behind ? 'Up to date.' : undefined, disabled: !behind || d?.live, onSelect: () => void act('git', async () => (await detailsApi.pull(id)).line) },
    { label: t('New branch…'), icon: 'plus', disabled: d?.live, onSelect: () => setNewBranch('') },
    { label: t('Check out pull request…'), icon: 'branch', disabled: d?.live, onSelect: () => setPrRef('') },
    { label: t('Copy branch name'), icon: 'copy', onSelect: () => void navigator.clipboard?.writeText(d?.branch ?? '').catch(() => {}) },
    { label: t('Push'), icon: 'share', desc: can('push'), disabled: !!can('push') || !gv, onSelect: () => (s.taskRepos?.length ? setSheet(true) : void act('git', () => gitPush(id))) },
    { label: t('Create PR'), icon: 'branch', desc: can('pr') && can('push') ? can('pr') : undefined, disabled: !gv || (!!can('pr') && !!can('push')), onSelect: () => (s.taskRepos?.length ? setSheet(true) : void act('git', () => gitPr(id, '', s.title))) },
  ]

  // The branch list is read when the picker opens, so a branch made a minute ago is there. Remote-only branches switch to a local one that tracks them.
  const [branches, setBranches] = useState<SelectOption[] | null>(null)
  const [newBranch, setNewBranch] = useState<string | null>(null)
  const [prRef, setPrRef] = useState<string | null>(null) // a pull request number or address to check out
  const loadBranches = () => { void detailsApi.branches(id).then((r) => setBranches([...r.branches.map((b) => ({ value: b, label: b, group: 'Local' })), ...(r.remote ?? []).map((b) => ({ value: b, label: b, group: 'Remote (origin)' }))])).catch((e) => { setBranches([]); setNote({ ok: false, text: errText(e) }) }) }
  useEffect(() => { if (d?.branch) loadBranches() }, [id, d?.branch]) // eslint-disable-line react-hooks/exhaustive-deps -- loadBranches only reads id

  const list = ports.data ?? []
  const shown = more ? list : list.slice(0, SERVER_PAGE)
  const hidden = list.length - shown.length
  const { helpers, rest: items } = splitLineage(lineage.data ?? [])
  const mergeIt = async () => { setBusy('merge'); setNote(null); try { const r = await tabApi.mergeBack(id); setNote({ ok: true, text: r.queued ? 'Merged back. It is queued behind the running turn.' : 'Merged back into the session it came from.' }); void lineage.reload(); emit('code:update', { sessionId: id }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(null) } }
  const mergeEntry: MenuEntry[] = canMergeBack(s) ? [{ label: s.sideOf ? 'Add this reply to the chat it came from' : 'Merge back to source conversation', icon: 'redo', disabled: busy === 'merge', desc: s.mergedBackAt ? 'Merged before; sends the latest reply again' : undefined, onSelect: () => void mergeIt() }, ...(items.length ? ['sep' as const] : [])] : []
  const lineageMenu: MenuEntry[] = [...mergeEntry, ...items.map((x) => ({ label: x.title, desc: x.relation, disabled: !x.id, onSelect: () => { if (x.id) openSession(x.id, x.agentId ?? s.agentId, x.title) } }))]
  const related = [...items, ...helpers]
  const relatedRunning = related.filter((x) => x.state === 'running' || x.live).length
  const scriptList = scripts.data?.scripts ?? []
  const scriptMenu: MenuEntry[] = scriptList.map((x) => ({ label: x.name, icon: 'play', desc: x.command.slice(0, 60), onSelect: () => { void scripts.reload().then(() => setConfirm(x.name)) } }))
  const liveIds = new Set((actions.data?.live ?? []).map((l) => l.id))
  const actionMenu: MenuEntry[] = (actions.data?.actions ?? []).map((x) => liveIds.has(x.id)
    ? { label: `Stop ${x.name}`, icon: 'stop', desc: t('Running'), onSelect: () => { void viewApi.stopAction(id, x.id).then(() => actions.reload()).catch((e) => setNote({ ok: false, text: errText(e) })) } }
    : { label: x.name, icon: ACTION_ICON[x.icon ?? 'play'], desc: x.command.slice(0, 60), onSelect: () => setRunAct(x) })
  const openPreview = (url: string) => openItem(itemFor({ type: 'preview', id: url, kind: 'url', title: previewLabel(url) }, s.agentId))
  const runAction = async () => {
    const a = runAct
    if (!a) return
    setBusy('action')
    try { const r = await viewApi.runAction(id, a.id, a.command); setNote({ ok: r.ok, text: r.running ? `${a.name} is running${r.previewUrl ? ` at ${r.previewUrl}` : ''}.` : r.ok ? `${a.name} finished.` : `${a.name} ${r.timedOut ? 'timed out' : 'failed'}.` }); void actions.reload() } catch (e) { setNote({ ok: false, text: errText(e) }); void actions.reload() } finally { setBusy(null); setRunAct(null) }
  }
  const runScript = async () => {
    const sc = scriptList.find((x) => x.name === confirm)
    if (!sc) return
    setBusy('script')
    try { const sh = await viewApi.startShell(id, { script: sc.name, command: sc.command }); wantShell(id, sh.id); setConfirm(null); onView('terminal') } catch (e) { setNote({ ok: false, text: errText(e) }); setConfirm(null) } finally { setBusy(null) }
  }

  const ch = d?.changes
  const hasWorkspace = !!d
  const showVc = !!d?.branch
  const stateLabel = d ? '' : det.err ? 'Details could not be read.' : ''
  const hand = choices.length > 0 && <div className="dp-pick" data-testid="dp-hand"><Select label={t('Hand to…')} value="" options={[{ value: '', label: t('Hand to…') }, ...choices]} onChange={(v) => { if (v) void shareWith('add', v) }} /></div>
  return (
    <aside className="dp" data-area ref={panel} data-testid="code-details" aria-label={t('Session details')}>
      <div className="dp-card">
        {children && <div className="dp-sec dp-session">{children}</div>}
        {!d && <div className={`dp-sec dp-loading${s.vcs !== 'none' ? ' git' : ''}`} role="status" aria-label={stateLabel || t('Loading')}>{stateLabel ? <p className="dp-empty">{stateLabel}</p> : <Skeleton lines={3} />}</div>}

        {hasWorkspace && (
          <Section label={t('workspace')}>
            <div className="dp-row static" data-testid="dp-folder"><Icon name="folder" /><Tip label={d.cwd}><span className="dp-label truncate" tabIndex={0}>{base(d.cwd)}</span></Tip>
              {filesHere && typeof desk?.revealPath === 'function' && <Button variant="ghost" className="dp-icon-btn" aria-label={t('Show the folder in Finder')} tip={d.cwd} onClick={() => void desk.revealPath(d.cwd).catch(() => {})}><Icon name="popout" /></Button>}
            </div>
            {native && <Button variant="ghost" className="dp-row" data-testid="dp-native" disabled={!!native.why} tip={native.why ?? t('The same conversation, in its own app')} onClick={() => void openNative(s).catch((e) => setNote({ ok: false, text: errText(e) }))}><Icon name="popout" /><span className="dp-label truncate">{t('Open in {app}', { app: native.app })}</span></Button>}
            <SessionRepos s={s} />
            {actionMenu.length > 0 && (
              <div className="dp-split" data-testid="dp-actions">
                <MenuTrigger label={t('Project actions')} items={actionMenu}>
                  {(p) => <Button {...p} variant="ghost" className="dp-row"><Icon name="play" /><span className="dp-label truncate">{t('Project actions')}</span><span className="dp-trail"><Icon name="chevronDown" /></span></Button>}
                </MenuTrigger>
              </div>
            )}
            {devMode && (scriptList.length
              ? (
                <div className="dp-split" data-testid="dp-scripts">
                  <MenuTrigger label={t('Project scripts')} items={scriptMenu}>
                    {(p) => <Button {...p} variant="ghost" className="dp-row"><Icon name="play" /><span className="dp-label truncate">{t('Run project script')}</span><span className="dp-trail"><Icon name="chevronDown" /></span></Button>}
                  </MenuTrigger>
                </div>
              )
              : scripts.data && <Button variant="ghost" className="dp-row" data-testid="dp-add-script" tip={t('Scripts come from package.json: open it in Files')} onClick={() => onView('files')}><Icon name="plus" /><span className="dp-label">{t('Add project script')}</span></Button>)}
          </Section>
        )}

        {showVc && (
          <Section label={t('version-control')}>
            <Combobox label={t('Switch branch')} className="dp-row" value={d.branch!} options={branches ?? [{ value: d.branch!, label: d.branch! }]} disabled={d.live} placeholder={t('Find a branch…')}
              onChange={(b) => { if (b !== d.branch) void act('branch', async () => { await detailsApi.switchBranch(id, b); return `Switched to ${b}.` }) }} />
            {newBranch !== null && (
              <input className="gx-field" aria-label={t('New branch name')} placeholder={t('New branch name, then Enter')} spellCheck={false} autoFocus value={newBranch} onChange={(e) => setNewBranch(e.target.value)} onBlur={() => setNewBranch(null)}
                onKeyDown={(e) => { if (e.key === 'Escape') setNewBranch(null); if (e.key === 'Enter' && newBranch.trim()) { const n = newBranch.trim(); setNewBranch(null); void act('branch', async () => { await detailsApi.switchBranch(id, n, true); return `Created and switched to ${n}.` }) } }} />
            )}
            {prRef !== null && (
              <input className="gx-field" aria-label={t('Pull request number or address')} placeholder={t('Pull request number or address, then Enter')} spellCheck={false} autoFocus value={prRef} onChange={(e) => setPrRef(e.target.value)} onBlur={() => setPrRef(null)}
                onKeyDown={(e) => { if (e.key === 'Escape') setPrRef(null); if (e.key === 'Enter' && prRef.trim()) { const n = prRef.trim(); setPrRef(null); void act('branch', async () => (await detailsApi.checkoutPr(id, n)).line) } }} />
            )}
            <div className="dp-split" data-testid="dp-commit">
              <Button variant="ghost" className="dp-row" disabled={busy === 'git' || nothingToDo} tip={nothingToDo ? t('Nothing to commit') : undefined} aria-busy={busy === 'git' || undefined} onClick={() => setSheet(true)}>
                {d.forge && d.forge !== 'github' ? <Icon name="branch" /> : <GithubMark />}<span className="dp-label truncate">{nothingToDo ? t('Nothing to commit') : gv && final(gv.can.push) ? t('Commit') : t('Commit, push & PR')}</span>
              </Button>
              <MenuTrigger label={t('Git actions')} align="end" items={gitItems}>
                {(p) => <Button {...p} variant="ghost" className="dp-chev" aria-label={t('More git actions')}><Icon name="chevronDown" /></Button>}
              </MenuTrigger>
            </div>
            {ch && (
              <Button variant="ghost" className="dp-row" data-testid="dp-changes" onClick={() => onView('diff')}>
                <Icon name="filediff" /><span className="dp-label truncate">{t('Changes')} <span className="dp-base">{ch.base ? t('vs {base}', { base: ch.base }) : t('Uncommitted')}</span></span>
                <span className="dp-totals"><span className={`dp-add${ch.add ? '' : ' zero'}`}>+{ch.add}</span><span className={`dp-del${ch.del ? '' : ' zero'}`}>−{ch.del}</span></span>
              </Button>
            )}
            {note && <p className={`dp-note${note.ok ? '' : ' bad'}`} role="status" data-testid="dp-note">{note.text}</p>}
          </Section>
        )}

        {list.length > 0 && (
          <Section label={t('servers')} title={t('Servers')}>
            <ul className="dp-servers" data-testid="dp-servers">
              {shown.map((v) => (
                <li key={`${v.pid}:${v.port}`} className="dp-srv-row">
                  <Button variant="ghost" className="dp-srv" data-testid="dp-server" aria-label={`Open preview: localhost:${v.port}`} tip={t('Open preview')} onClick={() => openPreview(`http://localhost:${v.port}`)}>
                    <Icon name="globe" />
                    <span className="dp-srv-text"><span className="dp-srv-title truncate">{t('localhost:{port}', { port: v.port })}</span><span className="dp-srv-sub truncate">{t('Agent · {process}', { process: v.process })}</span></span>
                  </Button>
                  <Button variant="ghost" className="dp-icon-btn" data-testid="dp-server-stop" icon="stop" aria-label={t('Stop localhost:{port}', { port: v.port })} tip={t('Stop')} onClick={() => { void detailsApi.stopServer(id, v.pid, v.port).then(() => ports.reload(), (e) => { setNote({ ok: false, text: errText(e) }); void ports.reload() }) }} />
                </li>
              ))}
            </ul>
            {list.length > SERVER_PAGE && (
              <Button variant="ghost" className="dp-row muted" onClick={() => setMore(hidden > 0)}>
                <Icon name={hidden > 0 ? 'chevronDown' : 'chevronUp'} /><span className="dp-label">{hidden > 0 ? `Show ${Math.min(hidden, SERVER_PAGE)} more` : t('Show less')}</span>
              </Button>
            )}
          </Section>
        )}

        {hasWorkspace && <MachineLoad sessionId={id} machineId={s.machineId} />}

        {hasWorkspace && s.vcs !== 'none' && (
          <div className="dp-sec">
            <Button variant="ghost" className="dp-row" data-testid="dp-fork" disabled={forkBusy} aria-busy={forkBusy || undefined} tip={t('A new worktree from where this session is now. This one keeps running.')} onClick={() => void forkIt()}><Icon name="branch" /><span className="dp-label truncate">{t('Fork session')}</span></Button>
            {forkErr && <p className="dp-note bad" role="status" data-testid="dp-fork-err">{forkErr}</p>}
          </div>
        )}

        {views && <div className="dp-sec dp-views">{views}</div>}

        <GoalSection goal={goal} last={s.lastGoal} busy={goalBusy} onSet={onGoal} />

        {(showVc || prsOf(s).length > 0) && <PullRequests s={s} />}
        <LinkedIssues s={s} />

        <section className="dp-sec" aria-labelledby="dp-h-shared">
          <div className="dp-head"><h3 id="dp-h-shared">{t('Shared with')}</h3>{!shared.length && hand}</div>
          <ul className="dp-chips" data-testid="dp-shared">
            {shared.map((b) => (
              <li key={b} className="dp-chip" data-testid="dp-bot">
                <span className="truncate">{nameOf(b)}</span>{b === s.agentId && <span className="dp-count" data-testid="dp-home">{t('home')}</span>}
                <Button variant="ghost" size="sm" icon="x" className="dp-chip-x" aria-label={`Remove ${nameOf(b)}`} tip={b === s.agentId && shared.length > 1 ? t('Remove. Another Bot becomes the home.') : t('Remove')} disabled={busy === `bot-${b}`} onClick={() => void shareWith('remove', b)} />
              </li>
            ))}
            {!shared.length && !choices.length && <li className="dp-empty">{t('No Bot has joined.')}</li>}
          </ul>
          {shared.length > 0 && hand}
          {!showVc && note && <p className={`dp-note${note.ok ? '' : ' bad'}`} role="status">{note.text}</p>}
        </section>

        {isClaude(s) && <CcUsage s={s} />}
        {s.engine === 'codex' && <CodexUsage s={s} />}
        <BoundLimits engine={s.engine ?? 'claude-code'} profileId={s.profile?.id} />

        {routines.some((r) => r.code?.sessionId === id && r.state !== 'done') && (
          <Section label={t('automations')} title={t('Automations')}><AutomationsSection sessionId={id} /></Section>
        )}

        {(s.tasks ?? []).some((t) => taskLive(t.status)) && (
          <Section label={t('tasks')} title={t('Background tasks')}>
            <Tasks tasks={s.tasks ?? []} onStop={stopTask} defaultOpen />
          </Section>
        )}

        {helpers.length > 0 && (
          <Section label={t('helpers')} title={t('Helpers')}>
            <ul className="dp-helpers" data-testid="dp-helpers">
              {helpers.map((x) => (
                <li key={x.id ?? x.title} className="dp-split" data-testid="dp-helper">
                  <Button variant="ghost" className="dp-row" disabled={!x.id} tip={t('Open in new tab')} onClick={() => { if (x.id) openSession(x.id, x.agentId ?? s.agentId, x.title) }}>
                    <span className={`cs-dot ${x.live ? 'running' : 'ended'}`} data-testid="dp-helper-dot" aria-label={x.live ? t('Working') : t('Not running')} />
                    <span className="dp-label truncate">{x.title}</span><span className="dp-count">{[x.engine && engineLabel({ engine: x.engine }), x.phase === 'needs_you' ? t('Needs you') : x.phase].filter(Boolean).join(' · ')}</span>
                  </Button>
                  {x.live && x.id && <Button variant="ghost" className="dp-chev" icon="stop" aria-label={`Stop ${x.title}`} tip={t('Stop')} disabled={busy === `stop-${x.id}`} onClick={() => void stopHelper(x.id!)} />}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {(related.length > 0 || mergeEntry.length > 0) && (
          <Section label={t('lineage')} title={t('Lineage')}>
            <MenuTrigger label={t('Related sessions')} align="start" items={lineageMenu}>
              {(p) => <Button {...p} variant="ghost" className="dp-row" data-testid="dp-lineage"><Icon name="bot" /><span className="dp-label truncate">{t('Related sessions')}</span><span className="dp-count tnum">{related.length}{relatedRunning ? ` · ${relatedRunning} running` : ''}</span><span className="dp-trail"><Icon name="chevron" /></span></Button>}
            </MenuTrigger>
          </Section>
        )}
        {(isClaude(s) || hasWorkspace) && <CcDetails s={s} extra={hasWorkspace ? <SideRows s={s} idle={!s.live && s.state !== 'running' && s.state !== 'waiting' && s.state !== 'queued'} onNote={(text) => setNote(text ? { ok: false, text } : null)} /> : undefined} />}
      </div>
      {isActive(s) && (
        <section className="dp-end-sec" aria-label={t('End')}>
          <Button variant="ghost" size="sm" className="dp-end" data-testid="dp-end" tip={t('Stops its process. History stays.')} onClick={() => void ender.end([s])}>{t('End session')}</Button>
          {ender.dialog}
        </section>
      )}
      {sheet && <CommitSheet id={id} title={s.title} onClose={() => setSheet(false)} onDone={(text, ok) => { setNote({ ok, text }); refresh(); emit('code:update', { sessionId: id }) }} />}
      {runAct && (
        <Dialog title={`Run ${runAct.name}?`} size="md" onClose={() => setRunAct(null)} footer={<><Button variant="ghost" onClick={() => setRunAct(null)}>{t('Cancel')}</Button><Button variant="primary" icon="play" loading={busy === 'action'} onClick={() => void runAction()}>{t('Run')}</Button></>}>
          <div className="tv-confirm" data-testid="action-confirm">
            <Banner kind="warn">{t('This runs the project\'s own command in this session\'s folder, as you. Its output goes into the session.')}</Banner>
            <pre className="tv-body">{runAct.command}</pre>
            {runAct.autoOpenPreview && <p className="hint">{t('When it prints a localhost address, that opens in the browser and the command keeps running until you stop it.')}</p>}
          </div>
        </Dialog>
      )}
      {confirm && scripts.data && scriptList.find((x) => x.name === confirm) && <ConfirmRun info={scripts.data} script={scriptList.find((x) => x.name === confirm)!} busy={busy === 'script'} onClose={() => setConfirm(null)} onRun={() => void runScript()} />}
    </aside>
  )
}
