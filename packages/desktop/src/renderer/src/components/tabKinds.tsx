import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ScopedBot, useApp } from '../context'
import { registerTabKind, type TabCloseEnv, type TabViewProps } from '../lib/tabKinds'
import { replaceItem, stageGet, type StageItem } from '../lib/stage'
import { forgetFileSource } from '../lib/htmlPage'
import { forgetWeb, handedSiteOf, isHanded, markHanded, newWebTab } from '../lib/webTab'
import { takeBack as takeBackLogin } from '../lib/handOff'
import { api } from '../api'
import { fileIconOf } from '../lib/downloads'
import { previewLabel } from '../../../shared/previewUrl'
import { botWebEntry, botWebHeld } from '../lib/botWeb'
import { feedSend, feedStateOf } from '../lib/browserFeed'
import { askConfirm } from '../ui'
import { Chat } from './Chat'
import { SubagentTab } from './SubagentTab'
import { NewTabTab } from './NewTabTab'
import { codeKinds } from '../plugins/claude-code/tab/kind'
import { ComputerTab } from './ComputerTab'
import { FileReview } from '../plugins/docs/FileReview'
import { StagePanel } from './StagePanels'
import { ExpandableViewer } from './viewer/ExpandableViewer'
import { FullView } from './FullView'

const BrowserTab = lazy(() => import('../plugins/boathouse-browser/BrowserTab').then((m) => ({ default: m.BrowserTab })))
const WebTab = lazy(() => import('./WebTab').then((m) => ({ default: m.WebTab })))
const BotWebTab = lazy(() => import('./BotWebTab').then((m) => ({ default: m.BotWebTab })))
const DownloadsPage = lazy(() => import('./DownloadsPage').then((m) => ({ default: m.DownloadsPage })))
const DownloadTab = lazy(() => import('./DownloadTab').then((m) => ({ default: m.DownloadTab })))
const PreviewTab = lazy(() => import('./PreviewTab').then((m) => ({ default: m.PreviewTab })))

/** An old thread, from before a Bot had one chat: the same chat view, read only (no composer, a banner says so). `tab.ref` is its session id. */
function HistoryView({ tab }: TabViewProps) {
  const { agents } = useApp()
  const agent = agents.find((a) => a.id === tab.botId)
  if (!agent) return null
  return <div className="wb-item"><ScopedBot agent={agent} sessionId={tab.ref}><Chat readOnly /></ScopedBot></div>
}

/** The unsaved dot: FileEditor announces its state for a file id. */
function useDirtyEvent(fileId: string | undefined, setDirty: (d: boolean) => void): void {
  useEffect(() => {
    if (!fileId) return
    const on = (e: Event) => { const d = (e as CustomEvent<{ fileId: string; dirty: boolean }>).detail; if (d.fileId === fileId) setDirty(d.dirty) }
    window.addEventListener('wb:dirty', on)
    return () => window.removeEventListener('wb:dirty', on)
  }, [fileId, setDirty])
}

/** Canvas and attachment: the existing viewer, full width. Its X closes the tab. */
function ItemView({ tab, close, setDirty }: TabViewProps) {
  const [expanded, setExpanded] = useState(false)
  useDirtyEvent(tab.item?.type === 'file' ? tab.item.id : undefined, setDirty)
  if (!tab.item) return null
  return <div className="wb-item"><ExpandableViewer inTab item={tab.item} expanded={expanded} onExpand={setExpanded} onClose={close} /></div>
}

function Preview(p: TabViewProps) {
  return <Suspense fallback={null}><PreviewTab {...p} /></Suspense>
}

/** `browser` tab: `tab.botId` is the Bot whose own browser it shows; `tab.ref` is that Bot's id, or an http(s) address to open there (the omnibox).  Closing the tab drops its socket, which hands back any take-over it started (server side). */
function BrowserKind({ tab, setTitle }: TabViewProps) {
  const { toast } = useApp()
  // An item handed over from a Browser page can go back: the Bot's browser address (and, if shared, its login for that site) returns to a Browser page in this place.
  const takeBack = isHanded(tab.id) ? async (url: string) => {
    const at = url || tab.ref
    await takeBackLogin(tab.botId, at, toast, handedSiteOf(tab.id)) // the login comes back first, so the page opens signed in; then this Bot's share is revoked
    markHanded(tab.id, false)
    replaceItem(tab.id, newWebTab(tab.botId, /^https?:\/\//i.test(at) ? at : undefined))
  } : undefined
  return <div className="wb-item"><Suspense fallback={null}><BrowserTab agentId={tab.botId} openUrl={/^https?:\/\//i.test(tab.ref) ? tab.ref : undefined} onTakeBack={takeBack} onTitle={setTitle} /></Suspense></div>
}

function Download(p: TabViewProps) {
  return <Suspense fallback={null}><DownloadTab {...p} /></Suspense>
}
function DownloadsKind(p: TabViewProps) {
  return <Suspense fallback={null}><DownloadsPage {...p} /></Suspense>
}
function Web(p: TabViewProps) {
  return <Suspense fallback={null}><WebTab {...p} /></Suspense>
}

registerTabKind({ kind: 'history', icon: 'chat', title: (t) => t.title || 'Old thread', component: HistoryView })
registerTabKind({ kind: 'canvas', icon: 'canvas', component: ItemView })
/** File: review and light edit (FileReview); attachments keep the plain viewer. It exposes no dirty state, so the unsaved dot still comes from FileEditor's wb:dirty event (ItemView listens). */
function FileTab(p: TabViewProps) {
  const [expanded, setExpanded] = useState(false)
  const item = p.tab.item
  useDirtyEvent(item?.type === 'file' ? item.id : undefined, p.setDirty)
  if (!item || item.type !== 'file') return <ItemView {...p} />
  // ItemView listens for files itself; this branch needs its own listener

  const v = <FileReview inTab fileId={item.id} agentId={p.tab.botId} title={item.title} edit={item.edit} expanded={expanded} onExpand={() => setExpanded((x) => !x)} onClose={p.close} />
  return <div className="wb-item">{expanded ? <FullView onEscape={() => setExpanded(false)}>{v}</FullView> : v}</div> // Expand fills the window (the review editor alone ignored `expanded`; unsaved text comes back from its drafts)
}
codeKinds.forEach(registerTabKind) // `code` (session tab; `term:` refs keep CodeTab) and `codeview` (Diff, Terminal, Files beside it)
registerTabKind({ kind: 'computer', icon: 'computer', title: (t) => t.title || 'Screen', component: ComputerTab })
registerTabKind({ kind: 'subagent', icon: 'sparkle', title: (t) => t.title || 'Subagent', component: SubagentTab })
registerTabKind({ kind: 'file', icon: 'file', component: FileTab })
registerTabKind({ kind: 'newtab', icon: 'globe', title: () => 'New tab', component: NewTabTab })
registerTabKind({ kind: 'preview', icon: (t) => (t.item?.kind === 'file' ? 'file' : 'globe'), title: (t) => t.title || (t.item?.kind === 'file' ? 'Preview' : previewLabel(t.ref)), component: Preview })
registerTabKind({ kind: 'dlview', icon: (t) => fileIconOf(t.title || ''), title: (t) => t.title || 'Download', component: Download })
<<<<<<< HEAD
registerTabKind({ kind: 'downloads', icon: 'download', title: () => 'Downloads', component: DownloadsKind })
registerTabKind({ kind: 'web', icon: 'globe', title: (t) => t.title || 'New page', component: Web, onClose: (t) => { forgetWeb(t.ref); forgetFileSource(t.ref) } })
=======
registerTabKind({ kind: 'web', icon: 'globe', title: (t) => t.title || 'New page', component: Web, onClose: (t) => { if (!stageGet().closed.some((c) => c.id === t.id)) { forgetWeb(t.ref); forgetFileSource(t.ref) } } }) // a page in Recently closed keeps its address, so reopening (even after a restart) loads it
>>>>>>> origin/build
/** Closing the page a Bot is working in stops that run: ask first ("Stop Kite?"). Any other Bot tab closes plainly. */
async function confirmDriven(t: StageItem, env: TabCloseEnv): Promise<boolean> {
  const bot = env.agents.find((a) => a.id === t.botId), st = feedStateOf(t.botId), e = botWebEntry(t.ref)
  const driven = (bot?.status === 'working' || bot?.status === 'thinking') && !st?.held && !!st?.tabId && e?.wc !== undefined && st.tabId === `t${e.wc}` && !st.heldTabs?.includes(st.tabId)
  if (!driven) return true
  const name = bot?.name ?? 'the Bot'
  if (!(await askConfirm({ title: `Stop ${name}?`, body: `${name} is working in this tab. Closing it stops the run.`, confirmLabel: 'Stop and close', danger: true }))) return false
  await api.interrupt(t.botId).catch(() => {})
  return true
}
registerTabKind({ kind: 'botweb', icon: 'globe', canClose: confirmDriven, onClose: (t) => { const st = feedStateOf(t.botId), e = botWebEntry(t.ref); if (botWebHeld(t.ref) || (st?.held && e?.wc !== undefined && st.tabId === `t${e.wc}`)) feedSend(t.botId, { t: 'control', on: false, ...(e?.wc !== undefined ? { tab: `t${e.wc}` } : {}) }) }, // closing a page you hold gives it back (the Bot would stay paused on a page that is gone)
  title: (t) => t.title || 'Bot browser', component: (p: TabViewProps) => <Suspense fallback={null}><BotWebTab {...p} /></Suspense> })
registerTabKind({ kind: 'browser', icon: 'globe', title: (t) => t.title || 'Browser', component: BrowserKind })
registerTabKind({ kind: 'viewer', icon: 'panel', component: ItemView })
/** Details, Computer, Context and the other Bot panels that used to live in the ⌘I pane. */
registerTabKind({ kind: 'pane', icon: 'panel', title: (t) => t.title || t.ref, component: ({ tab }: TabViewProps) => <StagePanel tab={tab} /> })
