import { lazy, Suspense, useEffect, useState } from 'react'
import { ApiError } from '../../../api'
import { on } from '../../../lib/bus'
import type { TabViewProps } from '../../../lib/tabKinds'
import { useApp } from '../../../context'
import { useCodeTheme } from '../useCodeTheme'
import { EmptyState, Spinner } from '../../../ui'
import { usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { secondaryViews } from './index'
import { viewAllowed } from './claude'
import { parseFileRef } from './fileTab'
import { parseSubRef } from './subagentRef'
import { appBase, parseAppRef } from './appTab'
import { McpAppCard } from '../../mcp/McpAppCard'
import { PageRender } from './PageRender'
import { parsePageRef } from './pageTab'
import { forgetSession, viewSessionCache } from './readCache'
import { t } from '../../../../../shared/i18n'

const SubagentTab = lazy(() => import('./SubagentTab').then((m) => ({ default: m.SubagentTab })))
const FilePane = lazy(() => import('./Files').then((m) => ({ default: m.PreviewPane })))

/** `codeview` item: ref is `<view>:<sessionId>`. Renders whatever view is registered under that id for the session. A deleted session says so and stops polling. */
export function ViewTab({ tab, setDirty }: TabViewProps) {
  const at = tab.ref.indexOf(':')
  const file = parseFileRef(tab.ref) // `file:<session>:<path>`: one file as its own tab
  const sub = parseSubRef(tab.ref) // `sub:<session>:<toolId>`: one subagent's timeline as its own tab
  const appv = parseAppRef(tab.ref) // `app:<session>:<view>`: one MCP App view as its own tab
  const page = parsePageRef(tab.ref) // `render:<session>:<media id>`: one html_render page as its own tab
  const view = tab.ref.slice(0, at), id = file ? file.sessionId : sub ? sub.sessionId : appv ? appv.sessionId : page ? page.sessionId : tab.ref.slice(at + 1)
  const { devMode } = useApp()
  const themed = useCodeTheme()
  const [gone, setGone] = useState(false)
  const { data: s, reload } = usePoll(async () => { try { return await codeApi.session(id) } catch (e) { if (e instanceof ApiError && e.status === 404) { setGone(true); forgetSession(id); return null } throw e } }, gone ? null : 3000, id, { store: viewSessionCache })
  useEffect(() => on('code:update', (d) => { const x = d as { sessionId?: string } | undefined; if (!x?.sessionId || x.sessionId === id) void reload() }), [id, reload]) // the session changed (a turn ended, a rename or Bot change elsewhere): the view follows at once
  if (file) return s ? <div className="wb-item" {...themed} data-testid="code-view-file"><Suspense fallback={<Spinner label={t('Loading…')} />}><FilePane session={s} path={file.path} onDirty={(d) => setDirty?.(d)} /></Suspense></div> : gone ? <div className="stage-panel"><EmptyState title={t('This session no longer exists')} /></div> : <div className="stage-panel"><Spinner label={t('Loading…')} /></div>
  if (sub) return s ? <div className="wb-item" {...themed} data-testid="code-view-sub"><Suspense fallback={<Spinner label={t('Loading…')} />}><SubagentTab session={s} toolId={sub.toolId} /></Suspense></div> : gone ? <div className="stage-panel"><EmptyState title={t('This session no longer exists')} /></div> : <div className="stage-panel"><Spinner label={t('Loading…')} /></div>
  if (page) return <div className="wb-item" {...themed} data-testid="code-view-page"><PageRender sessionId={page.sessionId} id={page.id} title={tab.title} fill /></div>
  if (appv) return <div className="wb-item" {...themed} data-testid="code-view-app"><McpAppCard data={{ ref: appv.ref, title: tab.title, base: appBase(appv.sessionId) }} state="done" createdAt={0} act={async () => false} /></div>
  const v = secondaryViews.find((x) => x.id === view)
  if (gone) return <div className="stage-panel"><EmptyState title={t('This session no longer exists')} /></div>
  if (!v || (s && !viewAllowed(v, devMode, s)) || (!s && v.devOnly && !devMode && v.id !== 'terminal')) return <div className="stage-panel"><EmptyState title={t('This view isn\'t available')} /></div>
  if (!s) return <div className="stage-panel"><Spinner label={t('Loading…')} /></div>
  return <div className="wb-item" {...themed} data-testid={`code-view-${view}`}><v.Component session={s} setDirty={setDirty} /></div>
}
