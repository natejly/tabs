import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { notifyError, ScopedBot, useApp } from '../context'
import { mainTarget, planClose, threadsOf, threadTitle, useThreads } from '../lib/threads'
import { TileCtx } from '../lib/tileContext'
import { registerTabKind, type TabCloseEnv, type TabViewProps } from '../lib/tabKinds'
import { openTab, quietFor, replaceTab, wbDispatch, wbGet } from '../lib/workbench'
import { forgetWeb, isHanded, markHanded, newWebTab } from '../lib/webTab'
import { askConfirm } from '../ui'
import { BotBrowserPeek } from '../plugins/boathouse-browser/Peek'
import { Chat } from './Chat'
import { FileReview } from '../plugins/docs/FileReview'
import { NewTabPage } from './NewTab'
import { ExpandableViewer } from './viewer/ExpandableViewer'
import { FullView } from './FullView'

const BrowserTab = lazy(() => import('../plugins/boathouse-browser/BrowserTab').then((m) => ({ default: m.BrowserTab })))
const WebTab = lazy(() => import('./WebTab').then((m) => ({ default: m.WebTab })))
const BotWebTab = lazy(() => import('./BotWebTab').then((m) => ({ default: m.BotWebTab })))
const PreviewTab = lazy(() => import('./PreviewTab').then((m) => ({ default: m.PreviewTab })))

/** Thread: the existing chat, pinned to this tab's thread (not the Bot's open one) so two threads of one Bot can sit side by side. */
function ThreadView({ tab, focused, solo }: TabViewProps) {
  const { agents } = useApp()
  const agent = agents.find((a) => a.id === tab.botId)
  const info = useMemo(() => ({ focused, solo, close: () => wbDispatch({ t: 'closePane', id: tab.id }), popOut: () => wbDispatch({ t: 'closePane', id: tab.id }) }), [focused, solo, tab.id])
  if (!agent) return null
  return <ScopedBot agent={agent} sessionId={tab.ref}><TileCtx.Provider value={info}><Chat /></TileCtx.Provider></ScopedBot>
}

/** A Bot's Main chat in a pane (a stand-in tab from paneTab; it never sits in the strip). Shows the Main thread once the Bot's list has loaded, so a side thread is never flashed in its place. */
function MainView({ tab, focused, solo }: TabViewProps) {
  const { agents } = useApp()
  const agent = agents.find((a) => a.id === tab.botId)
  const list = useThreads(tab.botId, agent?.currentSessionId ?? '')
  const info = useMemo(() => ({ focused, solo, close: () => wbDispatch({ t: 'closePane', id: tab.id }), popOut: () => wbDispatch({ t: 'closePane', id: tab.id }) }), [focused, solo, tab.id])
  if (!agent || !list) return null
  return <ScopedBot agent={agent} sessionId={mainTarget(list, agent.currentSessionId)}><TileCtx.Provider value={info}><Chat /></TileCtx.Provider></ScopedBot>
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
  return <div className="wb-item"><ExpandableViewer item={tab.item} expanded={expanded} onExpand={setExpanded} onClose={close} /></div>
}

function Preview(p: TabViewProps) {
  return <Suspense fallback={null}><PreviewTab {...p} /></Suspense>
}

/** `browser` tab: `tab.botId` is the Bot whose own browser it shows; `tab.ref` is that Bot's id, or an http(s) address to open there (the omnibox).  Closing the tab drops its socket, which hands back any take-over it started (server side). */
function BrowserKind({ tab, setTitle }: TabViewProps) {
  // A tab handed over from a Browser tab can go back: the Bot's browser address (and, if shared, its login for that site) returns to a Browser tab in this place.
  const takeBack = isHanded(tab.id) ? async (url: string) => {
    const at = url || tab.ref
    await window.desktop.web?.take(tab.botId, at).catch(() => 0) // the login first, so the page opens signed in
    markHanded(tab.id, false)
    replaceTab(tab.id, newWebTab(tab.botId, /^https?:\/\//i.test(at) ? at : undefined))
  } : undefined
  return <div className="wb-item"><Suspense fallback={null}><BrowserTab agentId={tab.botId} openUrl={/^https?:\/\//i.test(tab.ref) ? tab.ref : undefined} onTakeBack={takeBack} onTitle={setTitle} /></Suspense></div>
}

function Web(p: TabViewProps) {
  return <Suspense fallback={null}><WebTab {...p} /></Suspense>
}

/** Closing a thread tab archives the thread (kept as Archived, Undo in the toast), as ⌘W always has. The Main chat never archives: its X (and ⌘W) just closes the tab, and the rail reopens it. A busy thread asks first and keeps running. */
async function closeThreadTab(tab: { botId: string; ref: string }, env: TabCloseEnv): Promise<void> {
  const plan = planClose(threadsOf(tab.botId), tab.ref)
  if (plan.kind !== 'close') return
  const { cur, empty } = plan
  const name = threadTitle(cur)
  quietFor(tab.botId)
  try {
    const open = env.agents.find((a) => a.id === tab.botId)?.currentSessionId
    if (open === cur.id) {
      // archiving the open thread would start a blank one instead: move to another first, preferring one that already has a tab
      const tabbed = new Set(wbGet().tabs.map((t) => t.ref))
      const others = threadsOf(tab.botId).filter((t) => !t.archived && t.id !== cur.id).sort((a, b) => b.lastActivityAt - a.lastActivityAt)
      const next = others.find((t) => tabbed.has(t.id)) ?? others[0] ?? plan.next
      await api.openThread(tab.botId, next.id)
    }
    if (empty) return void env.toast(`Closed "${name}"`)
    await api.patchThread(tab.botId, cur.id, { archived: true })
    env.toast(`Closed "${name}"`, { ms: 6000, undo: { label: 'Undo', run: () => { void api.openThread(tab.botId, cur.id).catch(notifyError); openTab({ kind: 'thread', ref: cur.id, botId: tab.botId, title: cur.title }) } } }) // opening an archived thread brings it back
  } catch (e) { notifyError(e) }
}

registerTabKind({
  kind: 'thread', icon: 'chat', component: ThreadView, title: (t) => t.title || 'New thread',
  async canClose(tab) {
    const plan = planClose(threadsOf(tab.botId), tab.ref)
    return plan.kind !== 'close' || !plan.busy || askConfirm({ title: `Close "${threadTitle(plan.cur)}"?`, body: 'It is still working in this thread and keeps running in the background.', confirmLabel: 'Close anyway' })
  },
  onClose: (tab, env) => closeThreadTab(tab, env),
})
registerTabKind({ kind: 'main', icon: 'chat', title: () => 'Main chat', component: MainView })
registerTabKind({ kind: 'canvas', icon: 'panel', component: ItemView })
/** File: review and light edit (FileReview); attachments keep the plain viewer. It exposes no dirty state, so the unsaved dot still comes from FileEditor's wb:dirty event (ItemView listens). */
function FileTab(p: TabViewProps) {
  const [expanded, setExpanded] = useState(false)
  const item = p.tab.item
  useDirtyEvent(item?.type === 'file' ? item.id : undefined, p.setDirty)
  if (!item || item.type !== 'file') return <ItemView {...p} />
  // ItemView listens for files itself; this branch needs its own listener

  const v = <FileReview fileId={item.id} agentId={p.tab.botId} title={item.title} expanded={expanded} onExpand={() => setExpanded((x) => !x)} onClose={p.close} />
  return <div className="wb-item">{expanded ? <FullView onEscape={() => setExpanded(false)}>{v}</FullView> : v}</div> // Expand fills the window (the review editor alone ignored `expanded`; unsaved text comes back from its drafts)
}
registerTabKind({ kind: 'file', icon: 'file', component: FileTab })
registerTabKind({ kind: 'preview', icon: 'globe', component: Preview })
registerTabKind({ kind: 'web', icon: 'globe', title: (t) => t.title || 'New tab', component: Web, onClose: (t) => forgetWeb(t.ref) })
registerTabKind({ kind: 'botweb', icon: 'globe', title: (t) => t.title || 'Bot browser', component: (p: TabViewProps) => <Suspense fallback={null}><BotWebTab {...p} /></Suspense>, peek: BotBrowserPeek })
registerTabKind({ kind: 'browser', icon: 'globe', title: (t) => t.title || 'Browser', component: BrowserKind, peek: BotBrowserPeek })
registerTabKind({ kind: 'new', icon: 'plus', title: () => 'New tab', component: NewTabPage })
