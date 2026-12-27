import { FolderGone, SideChatHost } from './SideChat'
import { ordered } from './ordered'
import { EnvPicker } from '../EnvPicker'
import { useCodeMachines } from '../useCodeMachines'
import { chatGptAdminRequest, isChatGptWorkspaceLimit, CODE_ENGINE_ATTACH, CODE_ENGINE_LABELS, engineLabel, type CodeEvent, type CodeGoal, type CodeSendExtras, type CodeSession } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { api, errText } from '../../../api'
import { RunCtx } from '../../../components/Markdown'
import { useApp } from '../../../context'
import { useCodeTheme } from '../useCodeTheme'
import { ProjectMark } from '../sessions/Folders'
import { SessionsPanel } from '../sessions/SessionsPanel'
import { startConfig } from '../../../lib/startCoding'
import { useCell } from '../../../lib/swrCell'
import { RAIL_MIN, setRail, useRail } from '../sessions/rail'
import { HostLabel, useWidth } from './ComposerContext'
import { emit, on } from '../../../lib/bus'
import { showInline } from '../../../lib/inlineAsks'
import { isTypingTarget } from '../../../lib/keynav'
import { itemFor, openItem, replaceItem, shownIds, stageDispatch, stageGet, useStage } from '../../../lib/stage'
import type { TabViewProps } from '../../../lib/tabKinds'
import { Banner, Button, EmptyState, modalOpen, Skeleton, Spinner } from '../../../ui'
import { useCodeConfig, usePanelOpen, usePoll } from '../../coding/hooks'
import { codexApi } from '../../codex-cli/api'
import { codeStreaming, shownPartial } from './streamBlocks'
import { LiveOutput } from './liveOutputCtx'
import { AsideCard } from './AsideCard'
import { codeApi } from '../api'
import { codeError, setupAgentFor } from '../errors'
import { limitUntil, statusOf } from '../status'
import { tabApi } from './api'
import { ingest, runEventStream } from './liveEvents'
import { forgetKept, keepEvents, keptEvents } from './viewKeep'
import { forgetSession, tabSessionCache } from './readCache'
import { useSameValue } from '../../../lib/useSameValue'
import { CodeComposer } from './Composer'
import { sentPrompts } from './recall'
import { Pages } from './Pages'
import { secondaryViews } from './index'
import { Finder } from './Finder'
import { dropLinked, openLinked, requestOpenFile } from './openFile'
import { FileDialog } from './FileDialog'
import { confirmAndRun } from './runAction'
import { viewApi } from './viewApi'
import { FileLinkCtx, type FileLinkEnv } from '../../../components/fileLinkEnv'
import { fileRef } from './fileTab'
import { useFilesHere } from '../useCodeMachines'
import { requestDiffNav } from './diffNav'
import { codeKey, codeKeyLabel, keyReaches, stepSession, type CodeKey } from './keys'
import { buildRows, needsYou, planTextFor, phaseOf, planAskId, queueAfter, reportedModels, runningAgents, todosIdle, todosOf } from './model'
import { HelperAsks } from './HelperAsks'
import { InlineApproval, LivePlan } from './InlineAsk'
import { QuestionCard } from './QuestionCard'
import { AgentsRunning } from './AgentsRunning'
import { noteAgents } from './panelEnv'
import { canPr } from './surfaces'
import { openSubagentTab } from './subagentRef'
import { ProactiveAgents } from '../sessions/ProactiveAgents'
import { subagentModel } from './subagentModel'
import { Todos } from './Todos'
import { ElicitCard } from './ElicitCard'
import { StatusLine } from './CcParts'
import { viewAllowed } from './claude'
import { forkAndOpen, HandoffLinks } from './Handoff'
import { RenameTitle } from './RenameTitle'
import { SessionSwitcher } from './SessionSwitcher'
import { codeviewSession } from '../../../lib/codeNote'
import { DetailsPanel, detailsOpen, setDetailsOpen } from './Details'
import { Clipped, Transcript } from './Transcript'
import { isSleepNote, isStatusNote } from './clean'
import { DockTerm } from './DockTerm'
import { clampDock, dockWasOpen, readDockH, setDockOpen, writeDockH } from './dock'
import { useTermRunning } from './useTermRunning'
import './tab.css'
import './view.css'
import { useStreamActive, useViewActive } from '../../../components/KeepAlive'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'

/** Frame width (px) under which Details does not sit beside the transcript (transcript 420 + panel 292, less a little). */
/** The request this tab is waiting on (approval, plan or question): what ⌘⇧A focuses. */
const ASK_CARD = '.ct-ask :is(.approval.pending, .ct-askroot)'
const DETAILS_MIN = 712
const PAGE = 500
const status = (e: unknown): number | undefined => (e as { status?: number } | null)?.status

/** Opens a secondary view (Diff, Terminal, Files) beside the transcript through the Stage split. */
export const openView = (s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, view: string, label: string): void => {
  // An owner-started session is hosted by the main Bot (its approvals land there) but its tab can sit on another Bot's stage; the view opens beside the tab, on that same stage.
  const tab = stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)
  openItem({ kind: 'codeview', ref: `${view}:${s.id}`, botId: tab?.botId ?? s.agentId, title: `${label} · ${s.title}` }, { beside: true })
}

/** The coding session tab: header, transcript with inline approvals, composer. Closing it never stops the session. */
/** "Copy request for admin" on a ChatGPT workspace cap: a fixed request, with the plan Codex reports filled in. */
async function copyAdminRequest(s: CodeSession, toast: (m: string) => void): Promise<void> {
  const plan = await codexApi.status().then((st) => st.plan, () => undefined)
  try { await navigator.clipboard.writeText(chatGptAdminRequest({ ...(plan ? { plan } : {}), at: s.endedAt ?? Date.now() })); toast(t('Request copied. Send it to your workspace admin.')) } catch { toast(t('Could not copy the request.')) }
}

export function CodeSessionTab({ tab }: TabViewProps) {
  const envs = useCodeMachines() // only for the name when the record has none; one machine = nothing extra to show
  usePanelOpen()
  const id = tab.ref
  const { agents, openHref, selectedId, offline, devMode, settings: appSettings, toast } = useApp()
  const termRunning = useTermRunning(tab.ref)
  const [gone, setGone] = useState(false)
  const [dock, setDock] = useState(() => dockWasOpen(id))
  const [dockH, setDockH] = useState(readDockH)
  const dockFirst = useRef(true)
  const [details, setDetails] = useState(detailsOpen)
  useEffect(() => on('code:details', () => { if (stageGet().current === tab.id) { setDetailsOpen(true); setDetails(true) } }), [tab.id]) // ⌘K > Show forwarded ports
  // Live updates come from the event stream (coding cards, approvals); polling is the fallback: fast while the stream is down, slow otherwise.
  const run = usePoll(async () => { try { return await codeApi.session(id, true) } catch (e) { if (status(e) === 404) { setGone(true); forgetSession(id); forgetKept(id); return null } throw e } }, gone ? null : offline ? 1500 : 10_000, id, { store: tabSessionCache })
  const [tick, setTick] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const themed = useCodeTheme()
  const config = useCell(startConfig)
  const railOn = useRail()
  const railRoom = (useWidth(shell) ?? 0) >= RAIL_MIN, railShown = railRoom && railOn
  const railAgent = agents.find((a) => a.id === tab.botId) ?? agents.find((a) => a.isMain)
  const front = shownIds(useStage()).includes(tab.id)
  useEffect(() => { // a visible session renews its background-work lease (45 s), so Battery saver still fetches for what is on screen
    if (!front) return
    const renew = () => { if (!document.hidden) void api.healthLease([id]).catch(() => {}) }
    renew()
    const t = setInterval(renew, 30_000)
    return () => clearInterval(t)
  }, [front, id])
  const s = run.data
  const shownSession = useSameValue(s) // the transcript redraws every row when this object changes: a re-read that changed nothing (every poll, every switch back) is not a change
  const filesHere = useFilesHere(s?.machineId)
  const askId = s?.waiting?.kind === 'approval' ? s.waiting.approvalId : undefined
  useEffect(() => (front && askId ? showInline(askId) : undefined), [front, askId]) // this tab shows the ask itself while it is in front
  useEffect(() => { // other toasts sit above this tab's composer, never over it
    const c = root.current?.querySelector<HTMLElement>('.ct-composer')
    if (!front || !c) return
    const set = () => document.documentElement.style.setProperty('--stage-toast-lift', `${c.offsetHeight + 12}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(c)
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--stage-toast-lift') }
  }, [front, !!s])
  // One layout rule: Details sits beside the transcript only while the frame leaves the transcript its room (DETAILS_MIN). A narrower frame (a Diff or Files view open beside the session) closes it; the toggle still opens it as an overlay between the header and the composer, with a scrim over the transcript only.
  const [narrow, setNarrow] = useState(false)
  const wasNarrow = useRef(false)
  useEffect(() => { // the Details overlay starts under the header and ends over the composer, so the toggle and the composer stay in reach
    const head = root.current?.querySelector<HTMLElement>('.ct-head'), frame = root.current?.parentElement
    if (!head || !frame || typeof ResizeObserver === 'undefined') return
    const set = () => {
      const comp = root.current?.querySelector<HTMLElement>('.ct-composer')
      frame.style.setProperty('--ct-head-h', `${head.offsetHeight}px`)
      frame.style.setProperty('--ct-foot-h', `${comp ? Math.max(0, Math.round(frame.getBoundingClientRect().bottom - comp.getBoundingClientRect().top + 12)) : 0}px`) // a terminal docked under the box counts too
      const n = frame.clientWidth < DETAILS_MIN
      setNarrow(n)
      if (n && !wasNarrow.current) setDetails(false) // crossing into narrow closes it once (the saved preference is untouched)
      else if (!n && wasNarrow.current) setDetails(detailsOpen()) // and back out of it, it returns as the owner left it
      wasNarrow.current = n
    }
    set()
    const ro = new ResizeObserver(set)
    ro.observe(head); ro.observe(frame)
    const comp = root.current?.querySelector<HTMLElement>('.ct-composer')
    if (comp) ro.observe(comp)
    const lane = root.current?.querySelector('.ct-scroll-wrap') // it gives way when the terminal opens, which moves the box without resizing it
    if (lane) ro.observe(lane)
    return () => ro.disconnect()
  }, [!!s])
  useEffect(() => { // the overlay is dismissible: Escape closes it
    if (!narrow || !details) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !modalOpen()) { e.preventDefault(); e.stopPropagation(); setDetails(false) } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [narrow, details])
  const agentOf = s?.agentId
  useEffect(() => { // a stream event for this session (or, without one, this Bot) re-reads it; bursts count once
    let t: ReturnType<typeof setTimeout> | undefined
    const off = on('code:update', (d) => {
      const x = d as { sessionId?: string; agentId?: string } | undefined
      if (x?.sessionId ? x.sessionId !== id : !x?.agentId || x.agentId !== agentOf) return
      clearTimeout(t)
      t = setTimeout(() => { void run.reload(); setTick((n) => n + 1) }, 250)
    })
    return () => { off(); clearTimeout(t) }
  }, [id, agentOf]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const [events, setEvents] = useState<CodeEvent[]>(() => keptEvents(id)?.events ?? [])
  const after = useRef(keptEvents(id)?.after ?? 0)
  const read = useRef(events) // what `events` will be once the queued update lands: kept on the way out, with the cursor that matches it
  const [queued, setQueued] = useState(0)
  // Sends in flight or refused: shown at once under the transcript, grey; a failed one says why and offers Retry. Gone once the server has it.
  const [outbox, setOutbox] = useState<{ key: number; cid: string; text: string; steer: boolean; extras?: CodeSendExtras; failed?: string }[]>([])
  const outKey = useRef(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [optGoal, setOptGoal] = useState<{ text: string | null } | undefined>() // the owner's goal change, shown at once ("Setting…") until the server's answer is read back
  const inOrder = useRef(ordered()).current // hook: must sit above the early returns
  const [stopping, setStopping] = useState(false)
  const [moving, setMoving] = useState(false)
  const mac = /Mac/.test(navigator.platform)
  const keyAct = useRef<(k: CodeKey) => void>(() => {})
  const keyRulesRef = useRef(appSettings.keybindings ?? [])
  keyRulesRef.current = appSettings.keybindings ?? []
  const keyHint = (label: string, k: CodeKey) => { const c = codeKeyLabel(k, keyRulesRef.current, mac); return c ? `${label} ${c}` : label }
  const sendQueuedAct = useRef(() => {})
  const resumeAct = useRef(() => {})
  const [finder, setFinder] = useState<'file' | 'text' | null>(null) // ⌘P Go to file, ⌘⇧F Search in files
  const [finderFromPalette, setFinderFromPalette] = useState(false)
  const [linked, setLinked] = useState<{ path: string; line?: number } | null>(null) // the file a link in a reply opened over the chat
  useEffect(() => (front ? () => dropLinked(id) : undefined), [front, id]) // a kept tab stays mounted: a click still being looked up must not open anything over the tab chosen since
  useEffect(() => on('code:finder', (d) => { // the palette's Go to file / Search in files: only the session in front takes it
    const st = stageGet(), cur = st.items.find((i) => i.id === st.current)
    if (st.current !== tab.id && !(cur?.kind === 'codeview' && codeviewSession(cur.ref) === id)) return
    setFinderFromPalette(true); setFinder((d as { mode?: 'file' | 'text' } | undefined)?.mode === 'text' ? 'text' : 'file')
  }), [tab.id, id])
  useEffect(() => on('stop-run', () => { // ⌘. stops the front coding tab's turn too (the Bot chat beside it takes the same event)
    if (stageGet().current === tab.id && !modalOpen()) keyAct.current('stop')
  }), [tab.id])
  useEffect(() => { // the tab's keys: only while this tab is on screen and the key came from inside it (or from nowhere, while it is the front tab); never from another tab, the chat or a dialog
    // The tab key this press means for this tab, or null (not a tab key, not for this tab, or a dialog is open).
    const keyOf = (e: KeyboardEvent): CodeKey | null => {
      const el = root.current
      if (!el || e.defaultPrevented) return null
      const st = stageGet()
      if (!shownIds(st).includes(tab.id)) return null
      const t = e.target as HTMLElement | null
      const cur = st.items.find((i) => i.id === st.current)
      const sibling = cur?.kind === 'codeview' && codeviewSession(cur.ref) === id // this session's Diff or Files view is the front tab: its chords are still this session's
      const k = codeKey(e, mac, keyRulesRef.current)
      if (!k || !keyReaches(k, t, { inside: !!t && el.contains(t), front: st.current === tab.id, sibling: !!sibling, body: t === document.body }) || modalOpen()) return null
      return k
    }
    const onKey = (e: KeyboardEvent) => {
      const k = keyOf(e)
      if (!k) return
      e.preventDefault()
      keyAct.current(k)
    }
    // ⌘⇧A is also the app's jump to the waiting approval (KeyNav). When it reaches this tab and the tab has a request of its own, the tab answers it first (capture, then KeyNav sees it handled); otherwise KeyNav acts.
    const onAsk = (e: KeyboardEvent) => {
      if (keyOf(e) !== 'ask' || !root.current?.querySelector(ASK_CARD)) return
      e.preventDefault()
      keyAct.current('ask')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onAsk, true)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keydown', onAsk, true) }
  }, [tab.id, mac, id])
  useEffect(() => on('code:run-action', (d) => { // a project action's own key (script.<id>.run): the front session takes it
    const e = d as { actionId: string; done: boolean }
    if (stageGet().current !== tab.id || modalOpen()) return
    e.done = true
    void viewApi.actions(id).then((x) => { const a = x.actions.find((y) => y.id === e.actionId); if (a) void confirmAndRun({ id, agentId: tab.botId }, a, toast); else toast(t('This project has no action with that key')) }).catch(() => {})
  }), [tab.id, tab.botId, id, toast])
  const escAct = useRef<() => void>(() => {})
  useEffect(() => { // Esc interrupts the running turn from anywhere in this tab (Claude Code's Esc), not only from the message box. Everything that owns Esc keeps it: open layers, any field or terminal, an edit in progress, the pending request. Registered after the Details handler, so the overlay closes first.
    const onEsc = (e: KeyboardEvent) => {
      const el = root.current
      if (!el || e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const st = stageGet()
      if (!shownIds(st).includes(tab.id)) return
      const t = e.target as HTMLElement | null
      if (!t || !(el.contains(t) || t.dataset.tab === tab.id /* the tab's own frame holds focus after a click on plain text */ || (t === document.body && st.current === tab.id))) return
      if (modalOpen() || document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) return
      if (isTypingTarget(t) || t.closest('.ct-dock, .ct-ask, [role="separator"]') || el.querySelector('[data-editing]')) return
      e.preventDefault()
      escAct.current()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [tab.id])
  useEffect(() => { // ⌘J: focus follows the dock, and the choice survives the tab remounting
    setDockOpen(id, dock)
    if (dockFirst.current) { dockFirst.current = false; return }
    if (!dock) root.current?.querySelector<HTMLTextAreaElement>('.ct-composer textarea:not(:disabled)')?.focus() // not in a frame callback: a window that is not painting (background, occluded) holds those back and the focus lands seconds late
  }, [dock, id])
  // "Run" on a shell block in a reply: open the dock and paste the command into its terminal (the owner's click is the go-ahead; the shell is the owner's own)
  const runIn = useCallback((command: string) => {
    setDock(true)
    const paste = (tries: number) => {
      const ta = root.current?.querySelector<HTMLTextAreaElement>('[data-testid="ct-dock-term"] .xterm-helper-textarea')
      if (!ta) return void (tries > 0 && setTimeout(() => paste(tries - 1), 250))
      ta.focus()
      const dt = new DataTransfer(); dt.setData('text/plain', `${command.replace(/\n+$/, '')}\n`)
      ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }
    paste(20)
  }, [])
  const botName = useCallback((bid: string) => agents.find((a) => a.id === bid)?.name ?? 'Your Bot', [agents])
  const [partial, setPartial] = useState<string | null>(null) // the turn's text streaming in (never stored); the finished text event replaces it
  const { config: codeCfg } = useCodeConfig()
  const streaming = codeStreaming(codeCfg?.repos.find((r) => r.id === s?.repoId)?.defaults?.responseStreaming, appSettings.responseStreaming) // the project's Response streaming override, else Chat's
  useEffect(() => {
    const k = keptEvents(id)
    after.current = k?.after ?? 0; read.current = k?.events ?? []; setEvents(read.current); setQueued(0); setGone(false); setPartial(null); noEvents.current = false
    return () => keepEvents(id, read.current, after.current)
  }, [id])
  const live = !!s?.live
  const lastState = s?.state
  const pulling = useRef(false)
  const noEvents = useRef(false) // the events route answered 404: this session has none to read; polling it again would only repeat the error
  const idNow = useRef(id)
  idNow.current = id
  const [up, setUp] = useState(false) // the live stream is connected: the GET below is then only the initial load and gap catch-up
  const force = useRef(false)
  const take = useCallback((b: CodeEvent[], mine: string, page = false) => { // stream frames and GET pages meet here: dupes drop, a gap in the stream asks for a GET catch-up
    if (idNow.current !== mine) return
    const r = ingest(after.current, b, page)
    if (r.take.length) {
      after.current = r.after
      read.current = [...read.current, ...r.take.filter((e) => !isSleepNote(e) && !isStatusNote(e))] // old sessions carry the wake-from-sleep note; it is not for the owner
      setEvents(read.current)
      if (r.take.some((e) => e.kind === 'text')) setPartial(null)
      if (!page) setQueued((q) => queueAfter(q, r.take)) // live frames only: a page replays history, whose old queue events would wipe the count the server just gave
    }
    if (r.gap) { force.current = true; setTick((n) => n + 1) }
  }, [])
  useEffect(() => { // pull every new page until one comes back short (a long transcript catches up in one go)
    if (!s || pulling.current || noEvents.current) return
    if (up && !force.current) return
    force.current = false
    pulling.current = true
    const mine = id
    void (async () => {
      for (let i = 0; i < 40 && idNow.current === mine; i++) {
        const b = await tabApi.events(mine, after.current)
        if (idNow.current !== mine || !b.length) break
        take(b, mine, true) // what was read is kept, whatever else changed meanwhile (an effect re-run must not drop it)
        if (b.length < PAGE) break
      }
    })().catch((e) => { if (status(e) === 404) noEvents.current = true }).finally(() => { pulling.current = false; if (force.current) setTick((n) => n + 1) }) // a gap that arrived during the pull is pulled next
  }, [id, tick, up, s?.turns, s?.step, lastState, s?.costUsd, live]) // eslint-disable-line react-hooks/exhaustive-deps -- the poll's changes are the trigger
  const viewActive = useViewActive()
  const streamOk = useStreamActive() // a split with several streaming panes gives each only so many slots (the connection limit); the rest poll
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => setTick((n) => n + 1), up ? 30_000 : 4000); return () => clearInterval(t) }, [up, viewActive]) // fallback pull; with the stream up it is only a slow safety net
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => { const f = () => setVisible(document.visibilityState === 'visible'); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [])
  const hasS = !!s
  useEffect(() => { // the stream runs only while this tab is in front and the window visible; it reopens from the cursor, so hiding loses nothing
    if (!hasS || gone || !front || !visible || !streamOk) return
    const mine = id
    return runEventStream({
      open: (a, signal) => tabApi.eventStream(mine, a, signal),
      getAfter: () => after.current,
      onEvents: (b) => take(b, mine),
      onSnapshot: () => { force.current = true; setTick((n) => n + 1) },
      onUp: (v) => { if (idNow.current === mine) { setUp(v); if (!v) setPartial(null) } },
      onPartial: (t) => { if (idNow.current === mine) setPartial(t) },
      onOutput: (call, text) => { if (idNow.current === mine) setLiveOut((o) => ({ ...o, [call]: text })) },
    })
  }, [id, hasS, gone, front, visible, streamOk, take])
  useEffect(() => { if (s?.queued !== undefined) setQueued(s.queued) }, [s]) // the server's count is the truth after every read (a reload, a second window); the local bump only covers the gap between reads
  const [liveOut, setLiveOut] = useState<Record<string, string>>({}) // running commands' output, by call id; a finished row shows its stored result instead
  const turnOn = !!s?.live && (s.state === 'running' || s.state === 'waiting')
  useEffect(() => { if (!turnOn) { setPartial(null); setLiveOut({}) } }, [turnOn]) // a turn that ended leaves no streamed text behind
  // The pages chip follows the session's browser: a finished browser tool call (tab opened or closed) re-reads the session, which carries the page list.
  const browserDone = (() => { const ids = new Set(events.filter((e) => e.kind === 'tool_use' && e.name.endsWith('boathouse_browser')).map((e) => (e as { id: string }).id)); return events.filter((e) => e.kind === 'tool_result' && ids.has(e.toolUseId)).length })()
  useEffect(() => { if (browserDone && live) void run.reload() }, [browserDone]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const hint = s ? `${engineLabel(s)} · ${s.scratch ? 'scratch folder, no project' : s.repoId}${s.machineLabel ? ` · ${s.machineLabel}` : ''}` : undefined
  useEffect(() => { if (hint) stageDispatch({ t: 'patch', id: tab.id, patch: { hint } }) }, [hint, tab.id])
  // The agent's own rename (its rename_session tool) re-reads the session at once, so the new name does not wait for the poll.
  const renamedDone = (() => { const ids = new Set(events.filter((e) => e.kind === 'tool_use' && e.name.endsWith('rename_session')).map((e) => (e as { id: string }).id)); return events.filter((e) => e.kind === 'tool_result' && ids.has(e.toolUseId)).length })()
  useEffect(() => { if (renamedDone && live) { void run.reload(); emit('code:update', { sessionId: id }) } }, [renamedDone]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const title = s?.title
  const seen = useRef<{ id: string; title: string } | null>(null) // the last title the server gave this session: only a change on the server moves the tab (an owner's optimistic rename must not be undone by a stale read)
  useEffect(() => {
    if (!title) return
    const prev = seen.current?.id === id ? seen.current.title : undefined
    seen.current = { id, title }
    if (tab.title === 'Coding session' || (prev !== undefined && prev !== title && tab.title !== title)) stageDispatch({ t: 'patch', id: tab.id, patch: { title } })
  }, [title, id, tab.id, tab.title])

  useEffect(() => on('code-send-queued', () => sendQueuedAct.current()), [])
  useEffect(() => on('code-resume', (d) => { if ((d as { sessionId?: string })?.sessionId === id) resumeAct.current() }), [id])
  useEffect(() => on('code:open-view', (d) => { const e = d as { sessionId?: string; view?: string } | undefined; if (e?.sessionId === id && (e.view === 'terminal' || e.view === 'diff' || e.view === 'files')) keyAct.current(e.view) }), [id]) // a card in the transcript opens one of this session's views // above the early returns: a hook after them throws React error 310 on the render that finds the session
  if (gone) return <div className="ct"><div className="ct-body"><EmptyState title={t('This session no longer exists')} /></div></div>
  if (!s) return <div className="ct"><div className="ct-body">{run.err ? <Banner kind="error" onRetry={() => void run.reload()}>{run.err}</Banner> : <Skeleton lines={4} />}</div></div>
  const project = config.value?.repos.find((r) => r.id === s.repoId)
  const todos = todosOf(events)
  const upRows = runningAgents(events, s.live && (s.state === 'running' || s.state === 'waiting'), s.live)
  const agentsUp = upRows.length
  noteAgents(id, upRows.map((r) => ({ id: r.id, label: r.summary.replace(/^Subagent /, '') }))) // the empty panel's launcher lists them too
  const reported = reportedModels(events)
  const upModels = upRows.map((r) => { const m = subagentModel({ reported: reported.get(r.id), input: (r.input as { model?: unknown } | undefined)?.model, inherited: s.model }); return `${r.summary.replace(/^Subagent /, '')}${m ? ` · ${m.label}${m.source === 'inherited' ? ' (inherited)' : ''}` : ''}` })
  const phase = phaseOf(s)
  const stat = statusOf(s)
  const ctx = { session: s }
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); return true } catch (e) { setErr(errText(e)); return false } finally { setBusy(false); void run.reload(); emit('code:update', { sessionId: id }) } // the server is the truth, also after a refusal; the views beside the tab re-read too
  }
  // Sends never hold the shared `busy` flag (it disabled the composer between rapid messages) and go out one at a time in the order typed.
  // Take a waiting message back: the server withdraws it (or says it was already sent), and its words go into the composer.
  const queuedAct = (seq: number, action: 'edit' | 'remove') => {
    tabApi.withdraw(id, seq).then((r) => { if (action === 'edit') emit('code-edit-queued', { sessionId: id, text: r.text, hold: r.hold, attachments: r.attachments }) }).catch((e) => setErr(errText(e))).finally(() => { void run.reload(); emit('code:update', { sessionId: id }) })
  }
  const lastQueuedSeq = (() => { if (!s?.live && !s?.queuePaused) return undefined; const rows = buildRows(events, { engine: s.engine, paused: s.queuePaused }); for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]!; if (r.kind === 'owner' && r.queued && !r.undelivered) return r.seq } return undefined })() // Up arrow in an empty box edits this one
  const send = (text: string, steer: boolean, extras?: CodeSendExtras, cid: string = crypto.randomUUID()) => { // `cid` rides every try of this message, so a Retry after a slow accept is not a second send (server sendonce.ts)
    const key = ++outKey.current
    const files = !!extras?.attachments?.length // attachments stay in the composer until accepted, so a refusal shows there, not here
    setOutbox((o) => [...o, { key, cid, text, steer, extras }])
    return inOrder(async () => {
      setErr(null)
      try { const r = await tabApi.send(id, text, steer, extras, cid); if (r.queued) setQueued((q) => q + 1); setOutbox((o) => o.filter((x) => x.key !== key)); return true }
      catch (e) { if (files) { setOutbox((o) => o.filter((x) => x.key !== key)); setErr(errText(e)) } else setOutbox((o) => o.map((x) => (x.key === key ? { ...x, failed: errText(e) } : x))); return false }
      finally { void run.reload(); emit('code:update', { sessionId: id }) }
    })
  }
  const resend = (key: number) => { const m = outbox.find((x) => x.key === key); if (!m) return; setOutbox((o) => o.filter((x) => x.key !== key)); void send(m.text, m.steer, m.extras, m.cid) }
  const sendNow = () => act(() => tabApi.sendHeld(id)) // "Send now" (the chip, or ⌘Enter on an empty box): queued messages go in now, cutting the step in flight
  // The owner's goal change shows at once ("Setting…"), until the server's answer is read back.
  const setGoal = async (text: string | null) => {
    setOptGoal({ text }); const key = crypto.randomUUID()
    try { const ok = await act(() => tabApi.goal(id, text, key)); await run.reload().catch(() => undefined); return ok } finally { setOptGoal(undefined) }
  }
  const goal: CodeGoal | undefined = optGoal === undefined ? s.goal : optGoal.text === null ? undefined : { text: optGoal.text, native: CODE_ENGINE_ATTACH[s.engine ?? 'claude-code'].goal === 'native', setAt: Date.now(), by: 'owner', status: 'pending' }
  const end = () => void act(() => codeApi.stop(id)) // kills the session's process (Force stop, /end)
  const unresponsive = s.live && /^Not responding/.test(s.step ?? '')
  const stopTurn = () => { // stops the current turn only: queued messages wait (paused), the session stays. The route answers when the process confirms, or after 10 s.
    if (stopping) return
    setStopping(true); setErr(null)
    codeApi.interrupt(id).catch((e) => setErr(errText(e))).finally(() => { setStopping(false); void run.reload(); emit('code:update', { sessionId: id }) })
  }
  const moveIt = async () => { // ownership follows the computer it runs on: the tab keeps its id and reloads from the owning server
    setMoving(true); setErr(null)
    try { await codeApi.move(id); await envs.reload() } catch (e) { setErr(errText(e)) } finally { setMoving(false); void run.reload(); emit('code:update', { sessionId: id }) }
  }
  const confirmIt = async () => { // the one-time yes per computer: after it, this and the other sessions there move by themselves when idle
    setMoving(true); setErr(null)
    try { await codeApi.confirmLink(s.machineId!); await envs.reload() } catch (e) { setErr(errText(e)) } finally { setMoving(false); void run.reload(); emit('code:update', { sessionId: id }) }
  }
  const resumeNow = () => void act(() => codeApi.resumeNow(id))
  const retry = (confirm = false) => void act(() => (s.live ? tabApi.send(id, 'Continue.', false) : codeApi.resume(id, confirm)))
  resumeAct.current = () => retry()
  const lowMem = !!err && /resume anyway/.test(err) // the same prompt the New tab shows for a start
  sendQueuedAct.current = () => { if (queued > 0 && stageGet().current === tab.id) void sendNow() }
  const hasView = (v: string) => secondaryViews.some((x) => x.id === v && viewAllowed(x, devMode, s)) 
  escAct.current = () => { if (s.live && (s.state === 'running' || s.state === 'waiting') && !unresponsive) stopTurn() } // an unresponsive turn is the Force stop button's, not Esc's
  keyAct.current = (k) => {
    if (k === 'dock') setDock((o) => !o)
    else if (k === 'findfile' || k === 'search') { setFinderFromPalette(false); setFinder(k === 'findfile' ? 'file' : 'text') }
    else if (k === 'composer') root.current?.querySelector<HTMLTextAreaElement>('.ct-composer textarea:not(:disabled)')?.focus()
    else if (k === 'model' || k === 'effort' || k === 'effort+' || k === 'effort-') root.current?.querySelector<HTMLButtonElement>('[data-testid="ct-model"]:not(:disabled)')?.dispatchEvent(new CustomEvent('ct-open', { detail: k }))
    else if (k === 'branch') { if (!details) { setDetails(true); setDetailsOpen(true) } setTimeout(() => emit('code:branches', { sessionId: id }), details ? 0 : 150) } // the picker lives in the Details panel
    else if (k === 'ask') root.current?.querySelector<HTMLElement>(ASK_CARD)?.focus() // the request's card itself (approval, plan, question), never a button inside it; focus only: answering is ⌘↵ on the card, so a stray key never approves
    else if (k === 'stop') { if (s.live && (s.state === 'running' || s.state === 'waiting')) (unresponsive ? end() : stopTurn()) }
    else if (k === 'next' || k === 'prev') { const to = stepSession(stageGet().items, tab.id, k === 'next' ? 1 : -1); if (to) stageDispatch({ t: 'focus', id: to }) }
    else if (k === 'diff' || k === 'terminal' || k === 'files') { const v = secondaryViews.find((x) => x.id === k && hasView(k)); if (v) openView(s, v.id, v.label); }
  }
  const w = s.waiting
  const planAsk = planAskId(s)
  const inlineAsk = !!(planAsk || (w?.kind === 'approval' && w.approvalId) || ((w?.kind === 'question' || w?.kind === 'resume') && w.entryId))
  const afterAnswer = () => { void run.reload(); emit('code:update', { sessionId: id }) }
  const filesView = secondaryViews.find((v) => v.id === 'files')
  const inPanel = (rel: string, line?: number) => { dropLinked(id); setLinked(null); requestOpenFile(id, rel, line); if (filesView) openView(s, filesView.id, filesView.label) }
  const linkEnv: FileLinkEnv | undefined = s.cwd ? {
    cwd: s.cwd,
    local: filesHere,
    openFile: (rel, line, o) => {
      if (o?.panel) return inPanel(rel, line)
      void openLinked(id, rel, line, { show: () => { o?.from?.focus({ preventScroll: true }); setLinked({ path: rel, line }) }, hide: () => setLinked(null), panel: () => inPanel(rel, line) }) // the link takes the focus first: closing the dialog gives it back there
    },
    openTab: (rel) => openItem({ kind: 'codeview', ref: fileRef(id, rel), botId: stageGet().items.find((i) => i.kind === 'code' && i.ref === id)?.botId ?? s.agentId, title: `${rel.split('/').pop() ?? rel} · ${s.title}` }),
    openDiff: s.vcs !== 'none' && secondaryViews.some((v) => v.id === 'diff') ? (rel) => { const v = secondaryViews.find((x) => x.id === 'diff')!; requestDiffNav(id, { mode: 'branch', path: rel }); openView(s, v.id, v.label) } : undefined,
  } : undefined
  const views = secondaryViews.filter((v) => ((v.id === 'diff' || v.id === 'guide') && s.vcs !== 'none') || v.id === 'files' || v.id === 'terminal' || (v.id === 'pr' && canPr(s))) // a session in the live terminal shows that terminal too // a plain folder has no diff to show
  const diffView = views.find((v) => v.id === 'diff') // a turn's Changes card opens it
  return (
    <RunCtx.Provider value={runIn}>
    <div className="ct-shell" ref={shell}>
    {railShown && railAgent && <aside className="ct-threads stage-panel" aria-label={t('Thread list')}><SessionsPanel agent={railAgent} rail={{ current: id, open: (x) => replaceItem(tab.id, itemFor({ type: 'code', id: x.id, title: x.title }, tab.botId)), fresh: () => replaceItem(tab.id, { kind: 'pane', ref: 'Sessions', botId: tab.botId, title: t('Coding') }) }} /></aside>}
    <div className="ct-frame" {...themed}>
      {finder && <Finder id={id} mode={finder} fromPalette={finderFromPalette} onClose={() => setFinder(null)} onPick={(path, line) => { setFinder(null); requestOpenFile(id, path, line); const v = secondaryViews.find((x) => x.id === 'files'); if (v) openView(s, v.id, v.label) }} />}
      {linked && <FileDialog key={`${linked.path}:${linked.line ?? ''}`} session={s} path={linked.path} line={linked.line} front={front} onPanel={() => inPanel(linked.path, linked.line)} onClose={() => { dropLinked(id); setLinked(null) }} />}
    <div className="ct" ref={root} data-esc-turn={(s.live && (s.state === 'running' || s.state === 'waiting') && !unresponsive) || undefined} data-testid="code-session" data-phase={phase} data-status={stat.kind}>
      <header className="ct-head">
        {railRoom && <Button size="sm" variant="ghost" icon="panelLeft" aria-label={t('Thread list')} aria-pressed={railOn} tip={t('Thread list')} data-testid="ct-rail-toggle" onClick={() => setRail(!railOn)} />}
        <div className="ct-crumb">
          {!s.scratch && s.repoId && <><ProjectMark repo={project} label={project?.label ?? s.repoId} /><span className="ct-crumb-proj truncate">{project?.label ?? s.repoId}</span><span className="ct-crumb-sep" aria-hidden="true">/</span></>}
          <RenameTitle id={id} title={s.title} onSaved={(t) => { stageDispatch({ t: 'patch', id: tab.id, patch: { title: t } }); void run.reload(); emit('code:update', { sessionId: id }) }} />
          {!railShown && <SessionSwitcher tab={tab} />}
        </div>
        <div className="ct-actions"><HostLabel s={s} /><Button size="sm" variant="ghost" icon="terminal" aria-label={t('Terminal')} aria-pressed={dock} tip={keyHint('Terminal', 'dock')} data-testid="ct-dock-toggle" onClick={() => setDock(!dock)} /><Button size="sm" variant="ghost" icon="panel" aria-label={t('Session details')} aria-pressed={details} tip="Session details" data-testid="ct-details-toggle" onClick={() => { setDetails(!details); setDetailsOpen(!details) }} /></div>
      </header>
      <FolderGone s={s} />
      <SideChatHost s={s} front={front} />
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}{lowMem && <> <Button size="sm" onClick={() => retry(true)}>{t('Resume anyway')}</Button></>}</Banner>}
      {needsYou(s) && w && !inlineAsk && ( // the card pinned under the transcript is the ask; the banner only points at one answered in chat
        <div className="ct-needs" role="status" data-testid="ct-needs">
          <strong>{t('Needs you')}</strong>
          <span className="truncate">{w.title.split('\n')[0]}</span>
        </div>
      )}
      <LiveOutput.Provider value={liveOut}><FileLinkCtx.Provider value={linkEnv}><Transcript onQueued={s.live || s.queuePaused ? queuedAct : undefined} sendNow={queued > 0 && s.live && (s.state === 'running' || s.state === 'waiting') && !limitUntil(s) ? { busy, run: () => void sendNow() } : undefined} onFork={(turn) => void act(() => forkAndOpen(s, turn))} onDiff={diffView ? (nav) => { if (nav) requestDiffNav(id, nav); openView(s, diffView.id, diffView.label) } : undefined} events={events} partial={shownPartial(partial, streaming)} botName={botName} session={shownSession!} sessionId={id} waitingPlan={planAsk ? w?.toolUseId ?? '*' : undefined} onPlanDone={() => { void run.reload(); emit('code:update', { sessionId: id }) }} /></FileLinkCtx.Provider></LiveOutput.Provider>
      {outbox.map((m) => <div key={m.key} className="ct-owner ct-outbox" data-testid="ct-outbox"><div className="ct-bubble queued"><Clipped text={m.text} /></div><span className={`ct-owner-meta${m.failed ? ' failed' : ''}`} role={m.failed ? 'alert' : undefined}>{m.failed ? <>{t('Not sent: {why}', { why: m.failed })} · <Button size="sm" variant="ghost" className="ct-resend" onClick={() => resend(m.key)}>{t('Retry')}</Button></> : t('Sending…')}</span></div>)}
      {s.error && <div className="ct-errbar"><Banner kind="error" onRetry={s.state === 'running' || s.state === 'waiting' || s.state === 'queued' ? undefined : () => retry()} retryLabel={s.live ? 'Retry' : 'Resume'} busy={busy}><span data-testid="ct-error" title={devMode ? undefined : t('Turn on Dev mode in Settings for the raw error')}>{codeError(s.error, devMode)}</span>{setupAgentFor(s) && <Button size="sm" variant="ghost" data-testid="ct-setup-agent" onClick={() => emit('open-onboarding', { agent: setupAgentFor(s) })}>{t('Set up')}</Button>}{isChatGptWorkspaceLimit(s.error) && <Button size="sm" variant="ghost" data-testid="ct-admin-request" onClick={() => void copyAdminRequest(s, toast)}>{t('Copy request for admin')}</Button>}</Banner></div>}
      {needsYou(s) && w && (
        <div className="ct-ask">
          {planAsk ? <LivePlan s={s} askId={planAsk} text={planTextFor(events, w.toolUseId)} onDone={afterAnswer} />
            : w.kind === 'approval' && w.approvalId ? <InlineApproval s={s} />
            : (w.kind === 'question' || w.kind === 'resume') && w.entryId ? <QuestionCard sessionId={s.id} entryId={w.entryId} onDone={afterAnswer} />
            : <Button size="sm" variant="primary" onClick={() => (w.entryId && selectedId ? openHref(`chat/${selectedId}?entry=${w.entryId}`) : undefined)}>{t('Answer in chat')}</Button>}
        </div>
      )}
      {!s.delegatedBy && <HelperAsks s={s} />}
      {s.asides?.map((a) => <div key={a.id} className="ct-ask"><AsideCard sessionId={s.id} ask={a} onDone={afterAnswer} /></div>)}
      {s.elicit && <div className="ct-ask"><ElicitCard key={s.elicit.id} sessionId={s.id} e={s.elicit} onDone={afterAnswer} /></div>}
      <ProactiveAgents s={s} agents={upRows.map((r) => ({ id: r.id, label: r.summary.replace(/^Subagent /, '') }))} />
      <AgentsRunning n={agentsUp} models={upModels} agents={upRows.map((r) => ({ id: r.id, label: r.summary.replace(/^Subagent /, '') }))} onOpen={(tid) => { const r = upRows.find((x) => x.id === tid); if (r) openSubagentTab(s, { id: r.id, label: r.summary.replace(/^Subagent /, '') }) }} />
      <Todos todos={todos} idle={todosIdle(stat.kind, agentsUp)} />
      {s.queuePaused && queued > 0 && <p className="ct-status" role="status" data-testid="ct-paused"><span className="truncate">{t('Paused')}</span><Button size="sm" variant="ghost" disabled={busy} onClick={() => void sendNow()}>{t('Resume')}</Button></p>}
      {limitUntil(s) && <p className="ct-status" role="status" data-testid="ct-limit"><span className="truncate">{t('Usage limit reached. It resumes at {until}.', { until: stat.until })}</span><Button size="sm" variant="ghost" disabled={busy} onClick={resumeNow}>{t('Resume now')}</Button></p>}
      {s.notice && s.notice.kind !== 'failed' && !limitUntil(s) && <p className="ct-status" role="status" data-testid="ct-notice" data-kind={s.notice.kind}>{(s.notice.kind === 'offline' || s.notice.kind === 'restarting') && <Spinner />}<span className="truncate" title={s.notice.text}>{s.notice.text}</span></p>}
      {s.continuedOn ? <p className="ct-continued hint" data-testid="ct-continued">{t('This session was continued on {v0}; it can\'t take messages. Use the link in Session details to open the one that carries on.', { v0: s.continuedOn.machine?.label ?? CODE_ENGINE_LABELS[s.continuedOn.engine ?? 'claude-code'] })}</p>
        : <CodeComposer history={() => sentPrompts(buildRows(events, { engine: s.engine, paused: s.queuePaused }))} editLast={lastQueuedSeq ? () => queuedAct(lastQueuedSeq, 'edit') : undefined} s={s} busy={busy} stopping={stopping} onSend={send} onGoal={setGoal} onStop={stopTurn} onEnd={end} queued={queued} onSendQueued={() => void sendNow()} onView={(v) => { const x = secondaryViews.find((y) => y.id === v); if (x) openView(s, x.id, x.label) }} />}
      <DockTerm session={s} open={dock} onClose={() => setDock(false)} height={clampDock(dockH, root.current?.clientHeight ?? 800)} onHeight={setDockH} onCommit={writeDockH} />
    </div>
    {details && narrow && <div className="dp-scrim" data-esc-owner aria-hidden="true" onClick={() => setDetails(false)} />}
    {details && <DetailsPanel s={s} devMode={devMode} goal={goal} onGoal={setGoal} goalBusy={busy} onView={(v) => { const x = secondaryViews.find((y) => y.id === v); if (x) openView(s, x.id, x.label) }} views={<>
        <div className="ct-row">{views.map((v) => <Button key={v.id} size="sm" variant="ghost" icon={v.id === 'files' ? 'folder' : v.id === 'terminal' ? 'terminal' : v.id === 'diff' ? 'filediff' : v.id === 'guide' ? 'file' : 'branch'} aria-label={v.label} tip={v.id === 'diff' || v.id === 'files' || v.id === 'terminal' ? keyHint(v.label, v.id) : v.label} data-testid={`ct-view-${v.id}`} onClick={() => openView(s, v.id, v.label)}>{v.id === 'terminal' && termRunning && <span className="tm-run" role="img" aria-label={t('A process is running in a terminal')} />}</Button>)}
        </div>
        {s.pages && <div className="ct-row"><Pages pages={s.pages} agentId={s.agentId} /></div>}
      </>}>
        <div className="ct-row"><span className="dp-state truncate" data-testid="dp-state">{stat.label}</span></div>
        <div className="ct-row">
          {envs.machines.length > 1 && <EnvPicker machines={envs.machines} value={s.machineId} label={s.machineLabel} readOnly />}
          {s.sleepingAt && <span className="hint" data-testid="ct-sleeping" role="status">{t('Sleeping: wakes when you send a message')}</span>}
          {!s.peer && s.machineId && envs.machines.some((m) => m.id === s.machineId && m.linkAsk) && <Button size="sm" variant="ghost" data-testid="ct-link-ok" disabled={moving} title={`Keep it running without this computer: link ${envs.machines.find((m) => m.id === s.machineId)?.label ?? 'its computer'}`} onClick={() => void confirmIt()}>{t('Link')}</Button>}
          {!s.peer && s.machineId && envs.machines.some((m) => m.id === s.machineId && m.peerId) && <Button size="sm" variant="ghost" data-testid="ct-move" disabled={moving} onClick={() => void moveIt()}>{moving ? t('Moving…') : `Move to ${envs.machines.find((m) => m.id === s.machineId)?.label ?? 'its computer'}`}</Button>}
        </div>
        {s.statusLine && <StatusLine text={s.statusLine} />}
        {(s.continuedOn || s.continuedFrom || s.forkedFrom || s.delegatedBy) && <div className="ct-row ct-links" data-testid="ct-links"><HandoffLinks s={s} /></div>}
      </DetailsPanel>}
    </div>
    </div>
    </RunCtx.Provider>
  )
}
