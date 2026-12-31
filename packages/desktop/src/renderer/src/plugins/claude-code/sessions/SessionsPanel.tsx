import type { Agent, CodeGroup, CodeRepo, CodeSearchHit, CodeSession } from '@tabs/protocol'
import { forPlatform } from '../../../../../shared/platformWords'
import { isSnoozed, parseRowLayout, parseSnoozePresets, SNOOZE_FOREVER, snoozeAt, snoozeLabel } from '@tabs/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { notifyError, useApp } from '../../../context'
import { api, errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { NewTabCoding as CodingComposer, pickStartRepo } from '../../../components/NewTabCoding'
import { formatRelative } from '../../../lib/format'
import { itemFor, itemId, openItem, replaceItem, stageDispatch, stageGet } from '../../../lib/stage'
import { askConfirm, Banner, Button, Checkbox, Dialog, EmptyState, Skeleton, Tooltip, useNow } from '../../../ui'
import { ContextMenu, MenuTrigger, type MenuEntry } from '../../../ui/Menu'
import { isRemoteServer } from '../FolderBrowser'
import { MoveProjectDialog, startHere } from '../tab/SideChat'
import { TurnIntoProjectDialog } from '../tab/ScratchActions'
import { popOutApp } from '../../../lib/popout'
import { threadLink } from './threadLink'
import { holdFiles } from './droppedFiles'
import { ScopeMenu, readScope, writeScope } from './ScopeMenu'
import { codeApi } from '../api'
import { schemaPatch } from '../../SchemaSettings'
import { CustomSnooze } from './CustomSnooze'
import { enqueue, flushQueue, isOffline, readQueue } from './offlineQueue'
import { showToast } from '../../../lib/toast'
import { isEndKey } from './active'
import { useEndSessions } from './EndSessions'
import { canPurge, deleteSession, hasWorktree } from './deleteSession'
import { ImportPane } from './ImportPane'
import { UnsentDrafts } from './UnsentDrafts'
import { isUnread } from './pills'
import { Pinned, RailLines, RowCard, RowLines } from './RowLines'
import { RAIL_MIN, setRail, useRail } from './rail'
import { useWidth } from '../tab/ComposerContext'
import { useCodeTheme } from '../useCodeTheme'
import { nativeOpen, resumeCommand } from '../nativeApp'
import { openNative } from '../openNative'
import { useHereCheck } from '../useCodeMachines'
import { byDate, byProject, inScope, moveBefore, moveFolder, rangeIds, recent, scopeOptions, snippetParts, stateLabel, stateOf, sweepRange, type RepoInfo, type SortBy } from './model'
import { canMoveAway, copyText, copyPr, groupMany, markUnread, pinMany, regenTitles, settleMany, currentSessionId } from './actions'
import { Capped, groupMark, ProjectMark, SectionHead } from './Folders'
import { GroupDialog, NameDialog } from './Dialogs'
import { TagsDialog } from '../../../components/TagsDialog'
import { loadProjectOrder, saveProjectOrder, useListPrefs } from './listPrefs'
import { uiPrefs } from '../../../lib/uiPrefs'
import { pushUndo } from '../../../lib/undoStack'
import './sessions.css'
import { listKey } from './listKeys'
import { jumpHeld } from './jumpKeys'
import { openCode } from './openCode'
import { PluginPanels } from '../../../components/PluginSurfaces'
import { useViewActive } from '../../../components/KeepAlive'
import { SessionPageMark } from '../../../components/PageMark'
import { emit, on } from '../../../lib/bus'
import { t, tn, localeTag } from '../../../../../shared/i18n'

export { openCode }

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)

const dotClass = (s: CodeSession): string => { const st = stateOf(s); return st === 'running' ? 'running' : st === 'needs-you' ? 'waiting' : st === 'failed' ? 'failed' : st === 'ready' || st === 'waiting' ? 'ready' : 'ended' }

/** The Stage's Sessions list: the coding composer on top (a start opens that session's tab), then every coding session by date or in project folders, optionally in named groups. Right-click a row for its menu (the selection's, after Shift- or ⌘-click), drag pinned rows to reorder, ⌘Z undoes a pin, settle or group change. */
export function SessionsPanel({ agent, rail }: { agent: Agent; /** Drawn as the sidebar of an open session: the list alone. A row swaps the thread in that tab, New session turns the tab back into this page. */ rail?: { current: string; open(s: CodeSession): void; fresh(): void } }) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box)
  const railOn = useRail()
  const wide = !rail && (width ?? 0) >= RAIL_MIN // the page itself has room for both: the list at the left, the start box beside it
  const railed = !!rail || (wide && railOn)
  const themed = useCodeTheme()
  const { navigate, settings } = useApp()
  const keyRules = settings.keybindings ?? []
  const now = useNow(30_000)
  const [list, setList] = useState<CodeSession[] | null>(null)
  const [repos, setRepos] = useState<CodeRepo[]>([])
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<CodeSearchHit[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [settledOpen, setSettledOpen] = useState(false)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [sort, setSort] = useState<SortBy>('updated')
  const [presets, setPresets] = useState(() => parseSnoozePresets(''))
  const [custom, setCustom] = useState<CodeSession[] | null>(null)
  // Settled is the server's to page: the newest 20, then "Show more" (the list itself leaves it out).
  const [settled, setSettled] = useState<{ rows: CodeSession[]; total: number; err?: string; busy?: boolean }>({ rows: [], total: 0 })
  const sortRef = useRef(sort)
  sortRef.current = sort
  const settledRef = useRef(settled)
  settledRef.current = settled
  const loadSettled = useCallback(async (more = false) => {
    const have = settledRef.current.rows.length
    if (more) setSettled((st) => ({ ...st, busy: true, err: undefined }))
    try {
      const p = await codeApi.settledPage(more ? have : 0, more ? 20 : Math.max(20, have), sortRef.current === 'created' ? 'created' : 'updated')
      setSettled((cur) => ({ rows: more ? [...cur.rows, ...p.rows.filter((r) => !cur.rows.some((x) => x.id === r.id))] : p.rows, total: p.total }))
    } catch (e) { setSettled((cur) => ({ ...cur, busy: false, err: more ? errText(e) : cur.err })) }
  }, [])
  const [groups, setGroups] = useState<CodeGroup[]>([])
  const [identity, setIdentity] = useState<Record<string, string | null>>({})
  const viewActive = useViewActive()
  const [prefs] = useListPrefs(viewActive)
  const load = useCallback(() => { void loadSettled(); return codeApi.sessions({ settled: false }).then((rows) => setList((cur) => (cur && jumpHeld() ? cur : rows))).catch(() => setList((l) => l ?? [])) }, [loadSettled])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void load(), 4000); const off = on('code:update', () => void load()); return () => { clearInterval(t); off() } }, [load, viewActive]) // code:update: an End from a tab or here shows at once
  useEffect(() => { void codeApi.config().then((c) => setRepos(c.repos)).catch(() => undefined) }, [])
  const loadGroups = useCallback(() => (prefs.threadGroups ? codeApi.groups().then(setGroups).catch(() => undefined) : Promise.resolve()), [prefs.threadGroups])
  useEffect(() => { void loadGroups() }, [loadGroups, list])
  useEffect(() => { if (prefs.sessionsLayout === 'project' && viewActive) void codeApi.identities().then(setIdentity).catch(() => undefined) }, [prefs.sessionsLayout, viewActive, repos])
  const labels = useMemo(() => Object.fromEntries(repos.map((r) => [r.id, r.label])), [repos])
  const repoInfo = useMemo(() => new Map<string, RepoInfo>(repos.map((r) => [r.id, { id: r.id, path: r.path, label: r.label, machineId: r.machineId, grouping: r.grouping }])), [repos])
  const repoById = useMemo(() => new Map(repos.map((r) => [r.id, r])), [repos])
  const [layout, setLayout] = useState(() => parseRowLayout(''))
  const [ownRows, setOwnRows] = useState(false) // the owner arranged the rows: the sidebar follows that instead of the default
  useEffect(() => {
    if (!viewActive) return
    void api.settings().then((st) => {
      const c = st.plugins?.['claude-code']
      setLayout(parseRowLayout(c?.rowLayout)); setOwnRows(typeof c?.rowLayout === 'string' && !!c.rowLayout.trim()); setPresets(parseSnoozePresets(c?.snoozePresets)); setSort(c?.sessionSort === 'created' || c?.sessionSort === 'manual' ? c.sessionSort : 'updated')
    }).catch(() => undefined)
  }, [viewActive])
  useEffect(() => { void loadSettled() }, [sort, loadSettled]) // a new order is a new first page
  // Settles and snoozes tapped while the server could not be reached are sent when it is back.
  const send = useCallback((q: { id: string; op: 'settle' | 'snooze'; on?: boolean; until?: number | null }) => (q.op === 'settle' ? codeApi.settle(q.id, q.on === true) : codeApi.snooze(q.id, q.until ?? null)), [])
  useEffect(() => {
    const flush = () => { if (readQueue().length) void flushQueue(send).then((n) => { if (n) void load() }) }
    flush()
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [send, load])
  const label = useCallback((id: string) => labels[id] ?? id, [labels])
  // Full-text search: two letters or more, after a short pause. The box also filters the list by title, branch and engine while the results load.
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits(null); return }
    let live = true
    const t = setTimeout(() => void codeApi.search(term).then((h) => { if (live) setHits(h) }).catch(() => { if (live) setHits([]) }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  // Project and computer filter: any number of each, kept on this device; one that no longer has a session drops out. None chosen = all.
  const [proj, setProj] = useState(() => readScope('ss-project'))
  const [mach, setMach] = useState(() => readScope('ss-machine'))
  const scopes = useMemo(() => scopeOptions(list ?? [], label), [list, label])
  const projNow = useMemo(() => proj.filter((p) => scopes.projects.some((o) => o.value === p)), [proj, scopes])
  const machNow = useMemo(() => mach.filter((p) => scopes.machines.some((o) => o.value === p)), [mach, scopes])
  const shown = useMemo(() => inScope(list ?? [], projNow, machNow), [list, projNow, machNow])
  // "Add project" in the menu: the native folder dialog, so only when this app owns the server's disk.
  const [canAdd, setCanAdd] = useState(false)
  useEffect(() => { void isRemoteServer().then((r) => setCanAdd(!r && !!window.desktop?.pickFolder)) }, [])
  const addProject = async () => {
    const p = await window.desktop.pickFolder().catch(() => null)
    if (!p) return
    try { const out = await codeApi.addRepo(p); setRepos(out.repos); setProj((v) => { const n = [...v.filter((x) => x !== out.repoId), out.repoId]; writeScope('ss-project', n); return n }) } catch (e) { fail(e) }
  }
  const g = useMemo(() => recent(shown, label, hits ? '' : q, sort, now), [shown, label, q, hits, sort, now])
  const settledShown = useMemo(() => inScope(settled.rows, projNow, machNow), [settled.rows, projNow, machNow])
  const settledRows = useMemo(() => recent(settledShown, label, hits ? '' : q, sort, now).settled, [settledShown, label, q, hits, sort, now])
  const byId = useMemo(() => new Map([...shown, ...settledShown].map((s) => [s.id, s])), [shown, settledShown]) // drafts and search hits follow the project and computer filter too
  // Groups take their members out of the date / project list; a session whose group is gone or the setting is off is a plain row.
  const groupIds = useMemo(() => new Set(prefs.threadGroups ? groups.map((x) => x.id) : []), [groups, prefs.threadGroups])
  const history = useMemo(() => g.rows.filter((s) => !(s.groupId && groupIds.has(s.groupId))), [g.rows, groupIds]) // one list, working ones included
  const sortedGroups = useMemo(() => [...groups].sort((a, b) => Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || a.createdAt - b.createdAt), [groups])

  // Selection (⌘-click toggles, Shift-click takes a range), the row menu, and the dialogs it opens.
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | undefined>(undefined)
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null)
  const [renaming, setRenaming] = useState<CodeSession | null>(null)
  const [tagging, setTagging] = useState<CodeSession | null>(null)
  const [moving, setMoving] = useState<{ s: CodeSession; to: string } | null>(null) // a row dropped on another project's folder
  const [promoting, setPromoting] = useState<CodeSession | null>(null)
  const [groupDlg, setGroupDlg] = useState<{ group?: CodeGroup; ids?: string[] } | null>(null)
  const [pendingGroup, setPendingGroup] = useState<CodeGroup | null>(null) // "New session in group": the next start joins it
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => { try { return new Set<string>(JSON.parse(localStorage.getItem('boathouse.sessions.collapsed') ?? '[]')) } catch { return new Set() } })
  const [more, setMore] = useState<ReadonlySet<string>>(new Set())
  const flip = (set: ReadonlySet<string>, k: string): Set<string> => { const n = new Set(set); if (!n.delete(k)) n.add(k); return n }
  const toggleCollapsed = (k: string) => setCollapsed((c) => { const n = flip(c, k); try { localStorage.setItem('boathouse.sessions.collapsed', JSON.stringify([...n])) } catch { /* not remembered */ } return n })
  const order: string[] = [] // ids in the order drawn, for Shift-click ranges
  const fail = (e: unknown) => { notifyError(e) }
  const { end, dialog: endDialog } = useEndSessions(() => void load())
  const drawn = () => order.flatMap((id) => byId.get(id) ?? []) // the rows as drawn: a settle drag and "advance to the next" read it
  const orderRef = useRef<() => CodeSession[]>(drawn)
  orderRef.current = drawn
  const settle = (ss: readonly CodeSession[], on: boolean) => settleMany(ss, on, load, drawn())
  // Drag over several rows' settle buttons to settle (or bring back) the whole range.
  const [sweepIds, setSweepIds] = useState<string[]>([])
  const sweep = useRef<{ on: boolean; from: string; ids: string[] } | null>(null)
  const settleRef = useRef(settle)
  settleRef.current = settle
  useEffect(() => {
    const up = () => {
      const sw = sweep.current
      sweep.current = null
      setSweepIds([])
      if (sw && sw.ids.length > 1) void settleRef.current(sw.ids.flatMap((id) => orderRef.current().find((r) => r.id === id) ?? []), sw.on).catch(notifyError)
    }
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  }, [])
  // Snooze: hidden until a time (or until woken by hand); it keeps working and wakes early when it needs you.
  const snooze = async (ss: readonly CodeSession[], until: number | null) => {
    const done: CodeSession[] = []
    for (const s of ss) {
      try { await codeApi.snooze(s.id, until); done.push(s) } catch (e) { if (isOffline(e)) { enqueue({ id: s.id, op: 'snooze', until }); showToast(t('Offline: it snoozes when Tabs reconnects'), { ms: 6000 }) } else fail(e) }
    }
    if (!done.length) return
    void load()
    const what = done.length === 1 ? `"${done[0]!.title}"` : `${done.length} sessions`
    pushUndo(until === null ? t('Woke {what}', { what }) : until === SNOOZE_FOREVER ? t('Snoozed {what} until you wake it', { what }) : t('Snoozed {what} until {when}', { what, when: new Date(until).toLocaleString(localeTag(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }) }), async () => { await Promise.all(done.map((s) => codeApi.snooze(s.id, until === null ? (s.snoozedUntil ?? null) : null).catch(() => undefined))); await load() }, { kind: 'snooze' })
  }
  const snoozeMenu = (ss: readonly CodeSession[]): MenuEntry[] => [
    ...presets.flatMap((sp): MenuEntry[] => (snoozeAt(sp, now) ? [{ label: snoozeLabel(sp), onSelect: () => void snooze(ss, snoozeAt(sp, Date.now()) ?? Date.now() + 60_000) }] : [])),
    ...(presets.length ? ['sep' as const] : []),
    { label: t('Custom…'), onSelect: () => setCustom([...ss]) },
    { label: t('Indefinitely'), onSelect: () => void snooze(ss, SNOOZE_FOREVER) },
  ]
  const archive = async (ss: readonly CodeSession[], on: boolean) => {
    const todo = ss.filter((s) => !s.live && !s.peer)
    if (!todo.length) return
    if (on && uiPrefs().confirmArchive && !(await askConfirm({ title: todo.length === 1 ? t('Archive this session?') : t('Archive {v0} sessions?', { v0: todo.length }), body: t('It leaves the list. Unarchive it from the archive. Settings > General > Confirmations turns this question off.'), confirmLabel: t('Archive') }))) return
    void Promise.all(todo.map((s) => codeApi.archive(s.id, on))).then(() => { void load(); pushUndo(on ? t('Archived {what}', { what: todo.length === 1 ? `"${todo[0]!.title}"` : tn(todo.length, '{n} session', '{n} sessions') }) : t('Unarchived {what}', { what: todo.length === 1 ? `"${todo[0]!.title}"` : tn(todo.length, '{n} session', '{n} sessions') }), async () => { await Promise.all(todo.map((s) => codeApi.archive(s.id, !on).catch(() => undefined))); await load() }, { kind: 'archive' }) }).catch(fail)
  }
  const neverSettle = (ss: readonly CodeSession[]) => { const never = !ss.every((s) => s.autoSettle === 'never'); void Promise.all(ss.map((s) => codeApi.autoSettle(s.id, never))).then(load).catch(fail) }
  const setSortBy = (v: string) => { const next: SortBy = v === 'created' || v === 'manual' ? v : 'updated'; setSort(next); void api.patchSettings(schemaPatch('claude-code', 'sessionSort', next)).catch(notifyError) }

  const [del, setDel] = useState<CodeSession[] | null>(null)
  const [delBusy, setDelBusy] = useState(false)
  const [delErr, setDelErr] = useState<string | null>(null)
  const [purge, setPurge] = useState(false) // asked each time, never remembered
  const [dropWt, setDropWt] = useState(true)
  const askDelete = (ss: CodeSession[]) => { setDelErr(null); setPurge(false); setDropWt(true); setDel(ss); void codeApi.config().then((c) => setDropWt(c.deleteWorktreeWithThread !== 'never')).catch(() => {}) }
  const remove = async (ss: CodeSession[]) => {
    setDelBusy(true); setDelErr(null)
    try {
      for (const s of ss) {
        await deleteSession(s.id, purge && canPurge(s), hasWorktree(s) ? dropWt : undefined)
      }
      setDel(null); setSel(new Set()); void load()
    } catch (e) { setDelErr(errText(e)); void load() } finally { setDelBusy(false) }
  }

  const click = (e: MouseEvent, s: CodeSession) => {
    if (e.shiftKey) { setSel(new Set(rangeIds(order, anchor.current ?? currentSessionId() ?? undefined, s.id))); return }
    if (e.metaKey || e.ctrlKey) { setSel((c) => flip(c, s.id)); anchor.current = s.id; return }
    setSel(new Set()); anchor.current = s.id
    if (isUnread(s)) void codeApi.unread(s.id, false).then(load).catch(() => undefined)
    open(s, e.altKey) // Alt-click opens it beside
  }
  /** In the sidebar layout a row swaps the thread in place, unless it already has a tab or is asked for beside; otherwise it opens its own tab. */
  const open = (s: CodeSession, beside = false) => {
    if (beside || !(rail || wide) || stageGet().items.some((i) => i.kind === 'code' && i.ref === s.id)) return openCode(s, agent.id, beside)
    if (rail) return rail.open(s)
    replaceItem(itemId('pane', 'Sessions', agent.id), itemFor({ type: 'code', id: s.id, title: s.title }, agent.id))
  }

  // Dragging: pinned rows reorder (a drop on a pinned row puts the dragged one before it, pinning it first if needed); a pinned row dropped on an unpinned one is unpinned.
  const [drag, setDrag] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<string | null>(null)
  /** Custom order lets two unpinned rows of the history swap places. */
  const manualDrag = (d: CodeSession | undefined, t: CodeSession): boolean => sort === 'manual' && !!d && !d.pinnedAt && !t.pinnedAt && !d.settledAt && !t.settledAt && !d.peer && !t.peer && history.includes(d) && history.includes(t)
  const dropOnRow = async (target: CodeSession) => {
    const d = drag && byId.get(drag); setDrag(null); setDropAt(null)
    if (!d || d.id === target.id) return
    try {
      if (target.pinnedAt) {
        if (!d.pinnedAt) await pinMany([d], true, () => undefined)
        const ids = g.rows.filter((x) => x.pinnedAt || x.id === d.id).map((x) => x.id).filter((id) => id !== d.id)
        ids.splice(ids.indexOf(target.id), 0, d.id)
        await codeApi.pinOrder(ids)
        await load()
      } else if (d.pinnedAt) await pinMany([d], false, load)
      else if (manualDrag(d, target)) {
        const ids = moveBefore(history.filter((x) => !x.pinnedAt).map((x) => x.id), d.id, target.id) // Custom order: the dragged row goes just before the one it was dropped on
        await codeApi.manualOrder(ids)
        await load()
      }
    } catch (e) { fail(e) }
  }

  const copy = (ss: CodeSession[], what: 'id' | 'path' | 'branch') => copyText(ss.map((s) => (what === 'id' ? s.id : what === 'path' ? s.cwd : s.branch ?? '')).filter(Boolean).join('\n'), what === 'id' ? 'the thread ID' : what === 'path' ? 'the path' : 'the branch')
  const isHere = useHereCheck()
  const nativeItems = (s: CodeSession): MenuEntry[] => {
    const n = window.desktop?.coding ? nativeOpen(s, isHere(s)) : undefined
    return n ? [{ label: t('Open in {app}', { app: n.app }), icon: 'popout', ...(n.why ? { disabled: true, desc: n.why } : {}), onSelect: () => void openNative(s).catch(fail) }] : []
  }
  const menuItems = (ss: CodeSession[]): MenuEntry[] => {
    const one = ss.length === 1 ? ss[0]! : undefined
    const n = ss.length > 1 ? ` (${ss.length})` : ''
    const mutable = ss.filter((s) => !s.peer)
    const anyRead = ss.some((s) => !isUnread(s)), anyUnpinned = ss.some((s) => !s.pinnedAt && !s.settledAt), anyLive = ss.some((s) => s.live)
    const settle = ss.some((s) => !s.settledAt)
    const run = (p: Promise<unknown>) => void p.catch(fail)
    const items: MenuEntry[] = []
    if (one) items.push({ label: t('Open beside'), icon: 'panel', onSelect: () => openCode(one, agent.id, true) }, ...(window.desktop?.popOut ? [{ label: t('Open in its own window'), icon: 'popout' as const, onSelect: () => void popOutApp({ type: 'code', id: one.id, kind: one.agentId, title: one.title }) }] : []), { label: t('Rename'), icon: 'edit', shortcut: 'F2', onSelect: () => setRenaming(one) }, { label: t('Tags…'), icon: 'tag', disabled: !!one.peer, onSelect: () => setTagging(one) })
    items.push(
      { label: ss.length > 1 ? `Regenerate titles${n}` : 'Regenerate title', onSelect: () => run(regenTitles(mutable, load)) },
      { label: anyRead ? `Mark unread${n}` : `Mark read${n}`, icon: 'bell', onSelect: () => run(markUnread(ss, anyRead, load)) },
      { label: anyUnpinned ? `Pin${n}` : `Unpin${n}`, icon: 'pin', onSelect: () => run(pinMany(ss, anyUnpinned, load)) },
      { label: settle ? `Settle${n}` : `Bring back${n}`, icon: settle ? 'check' : 'redo', disabled: settle && ss.every((s) => s.live), onSelect: () => run(settleMany(ss, settle, load, drawn())) },
      ...(ss.every((s) => !s.settledAt && !s.archivedAt) ? [ss.some((s) => isSnoozed(s, now)) ? { label: `Wake${n}`, icon: 'bell' as const, onSelect: () => void snooze(ss, null) } : { label: `Snooze${n}`, icon: 'clock' as const, sub: snoozeMenu(ss) }] : []),
      { label: `Archive${n}`, icon: 'folder', disabled: anyLive, onSelect: () => archive(mutable, true) },
      { label: t('Never settle automatically'), checked: ss.every((s) => s.autoSettle === 'never'), onSelect: () => neverSettle(mutable) },
    )
    if (prefs.threadGroups) {
      items.push({ label: ss.length > 1 ? `Add to group${n}` : 'Group', sub: [
        ...sortedGroups.map((x): MenuEntry => ({ label: x.name, checked: ss.every((s) => s.groupId === x.id), onSelect: () => run(groupMany(ss, x.id, load)) })),
        ...(sortedGroups.length ? ['sep' as const] : []),
        { label: t('New group…'), onSelect: () => setGroupDlg({ ids: ss.map((s) => s.id) }) },
        { label: t('Remove from group'), disabled: !ss.some((s) => s.groupId), onSelect: () => run(groupMany(ss, null, load)) },
      ] })
    }
    if (one) {
      items.push('sep',
        ...nativeItems(one),
        { label: t('Copy link'), icon: 'copy', onSelect: () => copyText(threadLink(one), t('the session link')) },
        ...(one.peer ? [] : [{ label: t('Move to project…'), icon: 'folder' as const, disabled: one.live && one.state !== 'idle', onSelect: () => setMoving({ s: one, to: '' }) }]),
        ...(one.scratch ? [{ label: t('Turn into project…'), disabled: one.live, onSelect: () => setPromoting(one) }] : one.peer ? [] : [{ label: t('New session on this worktree'), icon: 'plus' as const, onSelect: () => run(startHere(one).then(load)) }]),
        { label: t('Link pull request…'), onSelect: () => emit('code:link-pr', { id: one.id }) },
        ...(canMoveAway(one) ? [{ label: t('Continue on another computer…'), icon: 'laptop' as const, onSelect: () => emit('code:continue', { id: one.id }) }] : []),
        { label: t('Copy'), icon: 'copy', sub: [
          { label: t('Link'), onSelect: () => copyText(threadLink(one), t('the session link')) }, { label: t('Thread ID'), onSelect: () => copy(ss, 'id') }, { label: t('Path'), onSelect: () => copy(ss, 'path') }, { label: t('Terminal command'), disabled: !resumeCommand(one), onSelect: () => copyText(resumeCommand(one)!, t('the command that continues it in a terminal')) }, { label: t('Branch'), disabled: !one.branch, onSelect: () => copy(ss, 'branch') },
          { label: t('Pull request link'), shortcut: forPlatform('⌘⌥C'), onSelect: () => void copyPr(one.id, 'url') }, { label: t('Pull request number'), shortcut: forPlatform('⌘⌥K'), onSelect: () => void copyPr(one.id, 'number') },
        ] },
        { label: t('Project settings'), onSelect: () => navigate('settings:coding/git') },
      )
    }
    if (anyLive) items.push({ label: ss.length > 1 ? `End sessions${n}` : 'End session', icon: 'x', onSelect: () => void end(ss.filter((s) => s.live)) })
    items.push('sep', { label: `Delete${n}`, icon: 'trash', danger: true, disabled: anyLive, onSelect: () => askDelete(ss) })
    return items
  }

  const row = (s: CodeSession) => {
    order.push(s.id)
    const st = stateOf(s)
    const kid = !!s.delegatedBy && byId.has(s.delegatedBy) && !byId.get(s.delegatedBy)!.settledAt
    const unread = isUnread(s)
    const asleep = isSnoozed(s, now)
    const ctx = { project: s.peer ? s.cwd.split('/').filter(Boolean).pop() ?? '' : label(s.repoId), now }
    return (
      <li key={s.id} className={`item-col pane-tile ss-tile${kid ? ' ss-helper' : ''}`} data-pinned={s.pinnedAt ? '' : undefined} data-current={rail?.current === s.id ? '' : undefined} data-helper={s.delegatedBy ? '' : undefined} data-selected={sel.has(s.id) ? '' : undefined} data-sweep={sweepIds.includes(s.id) ? '' : undefined} data-dragging={drag === s.id ? '' : undefined} data-drop={dropAt === s.id ? '' : undefined}
        draggable={!s.peer} onDragStart={(e) => { e.dataTransfer.setData('text/x-session', s.id); e.dataTransfer.setData('text/x-session-title', s.title); e.dataTransfer.effectAllowed = 'move'; setDrag(s.id) }} onDragEnd={() => { setDrag(null); setDropAt(null) }}
        onDragOver={(e) => { if (!s.peer && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setDropAt(s.id) } else if (drag && drag !== s.id && (s.pinnedAt || byId.get(drag)?.pinnedAt || manualDrag(byId.get(drag), s))) { e.preventDefault(); setDropAt(s.id) } }} onDragLeave={() => setDropAt((d) => (d === s.id ? null : d))} onDrop={(e) => { e.preventDefault(); if (!s.peer && e.dataTransfer.files.length) { e.stopPropagation(); setDropAt(null); holdFiles(s.id, [...e.dataTransfer.files]); open(s) } else void dropOnRow(s) }}
        onPointerEnter={() => { const sw = sweep.current; if (sw) { sw.ids = sweepRange(drawn(), sw.from, s.id, sw.on); setSweepIds(sw.ids) } }}
        onContextMenu={(e) => { e.preventDefault(); const ids = sel.has(s.id) ? [...sel] : [s.id]; if (!sel.has(s.id)) setSel(new Set()); setMenu({ x: e.clientX, y: e.clientY, ids }) }}>
        <Tooltip card side="right" label={<RowCard s={s} ctx={ctx} />}>
          <Button variant="ghost" className="pane-row ss-row" data-nav-item="" data-session={s.id} data-state={st} data-unread={unread ? '' : undefined} aria-pressed={sel.size ? sel.has(s.id) : undefined} onClick={(e) => click(e, s)}>
            <span className={`cs-dot ${dotClass(s)}`} aria-hidden="true" />
            <span className="ss-main">{!ownRows ? <RailLines s={s} ctx={ctx} repo={repoById.get(s.repoId)} /> : <RowLines layout={layout} s={s} ctx={ctx} />}</span>
            <SessionPageMark sessionId={s.id} />
            {ownRows && s.pinnedAt && <Pinned />}
          </Button>
        </Tooltip>
        <span className="ss-acts">
          <Button variant="ghost" size="sm" className="icon" icon="bell" aria-label={unread ? `Mark ${s.title} as read` : `Mark ${s.title} as unread`} aria-pressed={unread} tip={unread ? 'Mark as read' : 'Mark as unread'} data-testid="ss-unread" onClick={() => void codeApi.unread(s.id, !unread).then(load).catch(notifyError)} />
          {!s.settledAt && <Button variant="ghost" size="sm" className="icon" icon="pin" aria-label={s.pinnedAt ? `Unpin ${s.title}` : `Pin ${s.title}`} aria-pressed={!!s.pinnedAt} tip={s.pinnedAt ? 'Unpin' : 'Pin'} onClick={() => void pinMany([s], !s.pinnedAt, load).catch(notifyError)} />}
          {!s.settledAt && (asleep
            ? <Button variant="ghost" size="sm" className="icon" icon="bell" aria-label={`Wake ${s.title}`} tip="Wake now" data-testid="ss-wake" onClick={() => void snooze([s], null)} />
            : <MenuTrigger label={`Snooze ${s.title}`} items={snoozeMenu([s])} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="clock" aria-label={`Snooze ${s.title}`} tip="Snooze" data-testid="ss-snooze" />}</MenuTrigger>)}
          <Button variant="ghost" size="sm" className="icon" icon={s.settledAt ? 'redo' : 'check'} aria-label={s.settledAt ? `Bring back ${s.title}` : `Settle ${s.title}`} disabled={!s.settledAt && s.live} tip={s.settledAt ? 'Bring back' : s.live ? 'Stop it to settle it' : 'Settle: put it away (drag over rows to settle several)'} data-testid="ss-settle"
            onPointerDown={(e) => { if (e.button !== 0 || (!s.settledAt && s.live)) return; sweep.current = { on: !s.settledAt, from: s.id, ids: [s.id] }; setSweepIds([s.id]) }} onClick={() => void settle([s], !s.settledAt).catch(notifyError)} />
          <MenuTrigger label={`More for ${s.title}`} items={[{ label: t('Archive'), icon: 'folder', disabled: s.live || !!s.peer, onSelect: () => archive([s], true) }, { label: t('Never settle automatically'), checked: s.autoSettle === 'never', disabled: !!s.peer, onSelect: () => neverSettle([s]) }]} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="moreH" aria-label={`More for ${s.title}`} tip="More" data-testid="ss-more" />}</MenuTrigger>
          <Button variant="ghost" size="sm" className="icon" icon="trash" aria-label={`Delete ${s.title}`} data-testid="ss-delete" disabled={s.live} tip={s.live ? 'Stop it to delete it' : 'Delete'} onClick={() => askDelete([s])} />
        </span>
      </li>
    )
  }

  // Thread groups: a header (colour, name, count, most urgent state) over its members.
  const ungroup = async (x: CodeGroup, members: CodeSession[]) => {
    await codeApi.deleteGroup(x.id); await load(); await loadGroups()
    pushUndo(t('Ungrouped "{name}"', { name: x.name }), async () => { const n = await codeApi.createGroup(x.name, x.color); await Promise.all(members.map((s) => codeApi.setGroup(s.id, n.id))); await load(); await loadGroups() }, { kind: 'ungroup' })
  }
  const groupSection = (x: CodeGroup) => {
    const members = g.rows.filter((s) => s.groupId === x.id)
    const key = `g:${x.id}`, open = !collapsed.has(key)
    const items: MenuEntry[] = [
      { label: t('Rename or recolour…'), onSelect: () => setGroupDlg({ group: x }) },
      { label: x.pinnedAt ? 'Unpin group' : 'Pin group', icon: 'pin', onSelect: () => void codeApi.patchGroup(x.id, { pinned: !x.pinnedAt }).then(loadGroups).catch(fail) },
      { label: t('New session in group'), icon: 'plus', onSelect: () => { setPendingGroup(x); emit('code-compose') } },
      { label: t('Settle all'), icon: 'check', disabled: !members.some((s) => !s.live), onSelect: () => void settleMany(members, true, load, drawn()).catch(fail) },
      'sep', { label: t('Ungroup'), danger: true, onSelect: () => void ungroup(x, members).catch(fail) },
    ]
    return (
      <section key={x.id} className="pane-section ss-group" aria-label={`Group ${x.name}`} data-testid="sessions-thread-group">
        <SectionHead open={open} onToggle={() => toggleCollapsed(key)} mark={groupMark(x)} name={x.name} count={members.length} rows={members} onDropSession={(id) => { const d = byId.get(id); if (d) void groupMany([d], x.id, load).catch(fail) }}
          actions={<MenuTrigger label={`Group ${x.name} actions`} items={items}>{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="moreH" aria-label={`Group ${x.name} actions`} />}</MenuTrigger>} />
        {open && (members.length ? <ul className="list compact">{members.map(row)}</ul> : <p className="hint ss-empty">{t('Drop a session here, or use its menu.')}</p>)}
      </section>
    )
  }
  // "Group by project": pinned rows lead, then one collapsible folder per project (checkouts of one repository share a folder).
  const [manual, setManual] = useState<string[]>(loadProjectOrder) // Project order = Manual: this computer's folder order
  const folders = useMemo(() => (prefs.sessionsLayout === 'project' ? byProject(history.filter((s) => !s.pinnedAt), repoInfo, identity, prefs.projectGrouping, prefs.projectOrder, manual) : []), [history, prefs.sessionsLayout, prefs.projectGrouping, prefs.projectOrder, manual, repoInfo, identity])
  const moveProject = (key: string, by: -1 | 1) => { const next = moveFolder(folders.map((f) => f.key), key, by); setManual(next); saveProjectOrder(next) }
  const folderSection = (f: ReturnType<typeof byProject>[number]) => {
    const key = `p:${f.key}`, open = !collapsed.has(key)
    const repo = repoById.get(f.repoId)
    return (
      <section key={f.key} className="pane-section ss-group" aria-label={`Project ${f.label}`} data-testid="sessions-folder">
        <SectionHead open={open} onToggle={() => toggleCollapsed(key)} mark={<ProjectMark repo={repo} label={f.label} />} name={f.label} count={f.rows.length} rows={f.rows} testid="sessions-folder-toggle" onDropSession={(id) => { const d = byId.get(id); if (!d || d.peer || repoInfo.get(f.repoId)?.machineId || d.repoId === f.repoId || repoInfo.get(d.repoId)?.path === repoInfo.get(f.repoId)?.path) return; if (d.live) { showToast(t('Stop it, or wait until it is idle, to move it to another project')); return } setMoving({ s: d, to: f.repoId }) }}
          actions={<>
            {prefs.projectOrder === 'manual' && <MenuTrigger label={t('Order of {v0}', { v0: f.label })} items={[{ label: t('Move up'), icon: 'chevron', disabled: folders[0]?.key === f.key, onSelect: () => moveProject(f.key, -1) }, { label: t('Move down'), icon: 'chevron', disabled: folders[folders.length - 1]?.key === f.key, onSelect: () => moveProject(f.key, 1) }]}>{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="moreH" aria-label={t('Order of {v0}', { v0: f.label })} />}</MenuTrigger>}
            {repo && !repo.machineId ? <Button variant="ghost" size="sm" className="icon" icon="plus" aria-label={`New session in ${f.label}`} tip="New session here" onClick={() => { pickStartRepo(f.repoId); emit('code-compose') }} /> : undefined}
          </>} />
        {open && <Capped rows={f.rows} open={more.has(key)} onMore={() => setMore((m) => flip(m, key))} render={row} />}
      </section>
    )
  }

  const quiet = list !== null && !list.length && !settled.total && !q.trim() // nothing to list: the page is just the composer
  if (importing) return <div className="ss" {...themed}><ImportPane agent={agent} onBack={() => { setImporting(false); void load() }} onOpen={(s) => { setImporting(false); void load(); openCode(s, agent.id) }} /></div>
  const lead = history.filter((s) => s.pinnedAt)
  const pages = (
    <div className="ss-pages" data-testid="sessions-pages">
      {railed && <Button size="sm" variant="ghost" icon="settings" aria-label={t('Session settings')} tip={t('Session settings')} onClick={() => navigate('settings:coding/sessions')} />}
      <Button size="sm" variant="ghost" icon="branch" data-testid="sessions-open-pulls" aria-label={t('Pull requests')} tip={railed ? t('Pull requests') : undefined} onClick={() => openItem({ kind: 'pulls', ref: 'all', botId: agent.id, title: t('Pull requests') }, { beside: true })}>{railed ? null : t('Pull requests')}</Button>
      <Button size="sm" variant="ghost" icon="file" data-testid="sessions-open-issues" aria-label={t('Issues')} tip={railed ? t('Issues') : undefined} onClick={() => openItem({ kind: 'issues', ref: 'all', botId: agent.id, title: t('Issues') }, { beside: true })}>{railed ? null : t('Issues')}</Button>
    </div>
  )
  const options: MenuEntry[] = [
    { label: t('Last activity'), checked: sort === 'updated', onSelect: () => setSortBy('updated') }, { label: t('Created'), checked: sort === 'created', onSelect: () => setSortBy('created') }, { label: t('Custom order'), checked: sort === 'manual', onSelect: () => setSortBy('manual') },
    'sep', ...(prefs.threadGroups ? [{ label: t('New group'), icon: 'plus' as const, onSelect: () => setGroupDlg({}) }] : []), { label: t('Import'), icon: 'download', onSelect: () => setImporting(true) },
  ]
  const search = <input className="ss-search" type="search" placeholder={t('Search')} aria-label={t('Search sessions')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="sessions-search" />
  return (
    <div className="ss" ref={box} {...themed} data-testid={rail ? 'sessions-rail' : 'sessions-panel'} data-rail={rail ? 'tab' : railed ? 'page' : undefined} data-wide={wide ? '' : undefined} data-empty={quiet ? '' : undefined} onKeyDown={(e) => {
      if (e.key === 'Escape' && sel.size) { setSel(new Set()); e.stopPropagation() }
      else if (isEndKey({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey, onRow: !!(e.target as HTMLElement).closest('.ss-tile > .ss-row, .ss-row[data-session]'), inField: false })) {
        const s = byId.get((e.target as HTMLElement).closest<HTMLElement>('.ss-row')?.dataset.session ?? '')
        if (s?.live) { e.preventDefault(); void end(sel.has(s.id) ? [...sel].flatMap((id) => byId.get(id) ?? []).filter((x) => x.live) : [s]) }
      } else if (listKey(e.nativeEvent, e.currentTarget, { rules: keyRules, mac: MAC, rename: (id) => { const s = byId.get(id); if (s) setRenaming(s) } })) { e.preventDefault(); e.stopPropagation() }
    }}>
      {!railed && pages}
      {wide && <Button className="ss-railtoggle" size="sm" variant="ghost" icon="panelLeft" aria-label={t('Thread list')} aria-pressed={railOn} tip={t('Thread list')} data-testid="ct-rail-toggle" onClick={() => setRail(!railOn)} />}
      {!rail && <div className="ss-hero">
        <CodingComposer agent={agent} headline={wide || quiet} onStarted={(item) => { const gid = pendingGroup?.id; setPendingGroup(null); if (gid) void codeApi.setGroup(item.ref, gid).catch(() => undefined); replaceItem(itemId('pane', 'Sessions', agent.id), itemFor({ type: 'code', id: item.ref, title: item.title ?? 'Coding session' }, agent.id)); void load() }} /* the start turns this tab into the thread (replace opens it when the panel is not a tab) */ />
      </div>}
      <div className="ss-list">
      {pendingGroup && <div className="ss-pending" data-testid="sessions-pending-group"><span className="grow">{t('The next session joins "{name}"', { name: pendingGroup.name })}</span><Button variant="ghost" size="sm" onClick={() => setPendingGroup(null)}>{t('Cancel')}</Button></div>}
      {sel.size > 0 && <div className="ss-pending" data-testid="sessions-selection"><span className="grow">{t('{size} selected · right-click for actions', { size: sel.size })}</span><Button variant="ghost" size="sm" onClick={() => setSel(new Set())}>{t('Clear')}</Button></div>}
      {!hits && <UnsentDrafts byId={byId} onOpen={(s) => open(s)} />}
      {(railed || !quiet) && (
        <div className="ss-railhead">
          <span className="ss-find"><Icon name="search" size={14} />{search}</span>
          <MenuTrigger label={t('List options')} items={options} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" size="sm" icon="sort" aria-label={t('List options')} tip={t('List options')} />}</MenuTrigger>
          <Button variant="ghost" size="sm" icon="newchat" aria-label={t('New session')} tip={t('New session')} data-testid="sessions-rail-new" onClick={() => (rail ? rail.fresh() : emit('code-compose'))} />
        </div>
      )}
      {!quiet && (scopes.projects.length > 2 || scopes.machines.length > 2) && <ScopeMenu projects={scopes.projects} machines={scopes.machines} proj={projNow} mach={machNow} onProj={(v) => { setProj(v); writeScope('ss-project', v) }} onMach={(v) => { setMach(v); writeScope('ss-machine', v) }} onSettings={() => navigate('settings:coding/git')} onAdd={canAdd ? () => void addProject() : undefined} />}
      {endDialog}
      {menu && <ContextMenu x={menu.x} y={menu.y} label={t('Session actions')} items={menuItems(menu.ids.map((id) => byId.get(id)).filter((s): s is CodeSession => !!s))} onClose={() => setMenu(null)} />}
      {promoting && <TurnIntoProjectDialog s={promoting} onClose={() => setPromoting(null)} onDone={(line) => { showToast(line); void load() }} />}
      {moving && <MoveProjectDialog s={moving.s} initial={moving.to} onClose={() => setMoving(null)} onDone={() => void load()} />}
      {tagging && <TagsDialog title={`Tags for "${tagging.title}"`} initial={tagging.tags ?? []} onClose={() => setTagging(null)} run={(t) => codeApi.tags(tagging.id, t).then(load)} />}
      {renaming && <NameDialog title={t('Rename session')} initial={renaming.title} cta="Rename" onClose={() => setRenaming(null)} run={(t) => codeApi.rename(renaming.id, t).then(load)} />}
      {groupDlg && (
        <GroupDialog group={groupDlg.group} onClose={() => setGroupDlg(null)} run={async (name, color) => {
          if (groupDlg.group) await codeApi.patchGroup(groupDlg.group.id, { name, color })
          else { const made = await codeApi.createGroup(name, color); const ids = groupDlg.ids ?? []; await Promise.all(ids.map((id) => codeApi.setGroup(id, made.id))); if (ids.length) pushUndo(ids.length === 1 ? t('Grouped the session in "{name}"', { name }) : t('Grouped {n} sessions in "{name}"', { n: ids.length, name }), async () => { await Promise.all(ids.map((id) => codeApi.setGroup(id, null))); await load() }, { kind: 'group' }) }
          await loadGroups(); await load()
        }} />
      )}
      {del && (
        <Dialog role="alertdialog" size="sm" title={del.length === 1 ? `Delete "${del[0]!.title}"?` : `Delete ${del.length} sessions?`} onClose={() => setDel(null)} footer={<><Button variant="ghost" onClick={() => setDel(null)}>{t('Cancel')}</Button><Button variant="danger" loading={delBusy} onClick={() => void remove(del)} data-testid="ss-delete-confirm">{t('Delete')}</Button></>}>
          <p>{t('{v0} This cannot be undone.', { v0: del.length === 1 ? 'The session and its transcript are removed.' : 'The sessions and their transcripts are removed.' })}</p>
          {del.some(hasWorktree) && (
            <>
              <Checkbox checked={dropWt} onChange={setDropWt} label={del.length === 1 ? t('Also remove its worktree and branch') : t('Also remove their worktrees and branches')} data-testid="ss-delete-worktree" />
              <p className="hint ss-purge-hint">{t('Only when nothing would be lost: a worktree with uncommitted changes, unpushed commits or another session in it stays. Change the default in Settings > Projects & Git.')}</p>
            </>
          )}
          {del.some(canPurge) && (
            <>
              <Checkbox checked={purge} onChange={setPurge} label={t('Also delete Claude Code\'s own transcript')} data-testid="ss-delete-purge" />
              <p className="hint ss-purge-hint">{t('So it no longer shows in Claude Code\'s resume list. A session you imported keeps its original.')}</p>
            </>
          )}
          {delErr && <Banner kind="error">{delErr}</Banner>}
        </Dialog>
      )}
      {list === null && <Skeleton lines={4} />}
      {hits && (
        <section className="pane-section" aria-label={t('Search results')} data-testid="sessions-hits">
          {hits.some((h) => byId.has(h.sessionId))
            ? <h3 className="pane-title ss-hits-n">{hits.filter((h) => byId.has(h.sessionId)).length} {hits.filter((h) => byId.has(h.sessionId)).length === 1 ? 'match' : 'matches'}</h3>
            : <EmptyState title={t('No sessions match')} desc={t('Search covers titles, prompts, file names and what was said.')} />}
          <ul className="list compact">
            {hits.filter((h) => byId.has(h.sessionId)).map((h) => (
              <li key={h.sessionId} className="item-col pane-tile ss-tile">
                <Button variant="ghost" className="pane-row ss-row ss-hit" data-session={h.sessionId} onClick={(e) => { const s = byId.get(h.sessionId); if (s) open(s, e.metaKey || e.ctrlKey || e.altKey) }}>
                  <span className="ss-main">
                    <span className="truncate item-title" title={h.title}>{h.title}</span>
                    <span className="hint truncate">{[label(h.repoId), h.branch, formatRelative(h.at, now)].filter(Boolean).join(' · ')}</span>
                    <span className="ss-snip">{snippetParts(h.snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!hits && list !== null && !g.rows.length && !g.snoozed.length && !settledRows.length && q.trim() && <EmptyState title={t('No sessions match')} />}
      {quiet && !railed && <Button variant="ghost" size="sm" className="ss-import-quiet" data-testid="sessions-import" onClick={() => setImporting(true)}>{t('Import sessions')}</Button>}
      {!hits && prefs.threadGroups && sortedGroups.map(groupSection)}
      {!hits && prefs.sessionsLayout === 'project' && (
        <>
          {lead.length > 0 && <section className="pane-section ss-group" aria-label={t('Pinned')} data-testid="sessions-group"><ul className="list compact">{lead.map(row)}</ul></section>}
          {folders.map(folderSection)}
        </>
      )}
      {!hits && prefs.sessionsLayout !== 'project' && history.length > 0 && (
        <section className="pane-section ss-group" aria-label={t('Sessions')} data-testid="sessions-group">
          <ul className="list compact">{byDate(history, now, sort).flatMap((b) => b.rows).map(row)}</ul>
        </section>
      )}
      {!hits && g.snoozed.length > 0 && (
        <section className="pane-section ss-group" aria-label={t('Snoozed')}>
          <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={snoozedOpen} data-testid="sessions-snoozed-toggle" onClick={() => setSnoozedOpen((v) => !v)}><span className="ss-chev" data-open={snoozedOpen ? '' : undefined} aria-hidden="true"><Icon name="chevron" size={12} /></span>{t('Snoozed · {length}', { length: g.snoozed.length })}</Button>
          {snoozedOpen && <ul className="list compact" data-testid="sessions-snoozed">{g.snoozed.map(row)}</ul>}
        </section>
      )}
      {!hits && settled.total > 0 && (
        <section className="pane-section ss-group" aria-label={t('Settled')}>
          <div className="ss-head" onDragOver={(e) => { if (drag) e.preventDefault() }} onDrop={(e) => { e.preventDefault(); const d = drag && byId.get(drag); setDrag(null); if (d) void settle([d], true).catch(fail) }}>
            <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={settledOpen} data-testid="sessions-settled-toggle" tip="Drop a session here to settle it" onClick={() => setSettledOpen((v) => !v)}><span className="ss-chev" data-open={settledOpen ? '' : undefined} aria-hidden="true"><Icon name="chevron" size={12} /></span>{t('Settled · {total}', { total: settled.total })}</Button>
          </div>
          {settledOpen && <ul className="list compact" data-testid="sessions-settled">{settledRows.map(row)}</ul>}
          {settledOpen && settled.err && <Banner kind="error">{settled.err} <Button variant="ghost" size="sm" onClick={() => void loadSettled(true)}>{t('Retry')}</Button></Banner>}
          {settledOpen && !settled.err && settled.rows.length < settled.total && <Button variant="ghost" size="sm" className="ss-more" loading={settled.busy} data-testid="sessions-settled-more" onClick={() => void loadSettled(true)}>{t('Show more')}</Button>}
        </section>
      )}
      {!hits && <PluginPanels slot="sessions-foot" agentId={agent.id} />}
      {custom && <CustomSnooze title={custom.length === 1 ? custom[0]!.title : `${custom.length} sessions`} onClose={() => setCustom(null)} onPick={(until) => { const c = custom; setCustom(null); void snooze(c, until) }} />}
      </div>
      {railed && pages}
    </div>
  )
}
