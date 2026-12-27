import { lazy, Suspense, useEffect } from 'react'
import { CodeTab } from '../../../components/CodeTab'
import type { TabKind, TabViewProps } from '../../../lib/tabKinds'
import type { StageItem } from '../../../lib/stage'
import { Icon } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { ensureMeta, metaOf, useEnsureMeta } from './sessionMeta'
import { sessionTabName, sessionTabTip, type SessionNameInfo } from './tabName'
import { Spinner } from '../../../ui'
import './views'
import { escToComposer } from './panelBack'
import { keepPanels } from './panelKeep'
import { closeHomeShell } from './homeShell'
import { codeviewSession } from '../../../lib/codeNote'
import { t } from '../../../../../shared/i18n'

const SessionTab = lazy(() => import('./CodeSessionTab').then((m) => ({ default: m.CodeSessionTab })))
const Launcher = lazy(() => import('./PanelLauncher').then((m) => ({ default: m.PanelLauncher })))
const TerminalTab = lazy(() => import('./TerminalTab').then((m) => ({ default: m.TerminalTab })))
const ViewTab = lazy(() => import('./ViewTab').then((m) => ({ default: m.ViewTab })))
const fb = <div className="stage-panel"><Spinner label={t('Loading…')} /></div>

/** `code` kind: a session is the owner's coding tab; a bare coding terminal (`term:<id>`) keeps the watch-only terminal. */
const CodeKind = (p: TabViewProps) => (p.tab.ref.startsWith('term:') ? <CodeTab {...p} /> : <Suspense fallback={fb}><SessionTab {...p} /></Suspense>)

const infoOf = (t: StageItem): SessionNameInfo => { ensureMeta(t.ref); const m = metaOf(t.ref); return { title: m?.title ?? t.title, cwd: m?.cwd, branch: m?.branch, scratch: m?.scratch } }
/** The session's provider logo (Claude, OpenAI), else the code glyph; a bare coding terminal keeps the terminal glyph. */
function SessionIcon({ tab, size }: { tab: StageItem; size: number }) {
  useEnsureMeta(tab.ref)
  const m = tab.ref.startsWith('term:') ? undefined : metaOf(tab.ref)
  return <ProviderLogo model={m?.model} engine={m ? m.engine ?? 'claude-code' : undefined} size={size} fallback={<Icon name="terminal" size={size} />} />
}
/** "Diff · <session>": the session part reads as the session's tab name. */
function viewTitle(t: StageItem): string {
  const [label, ...rest] = (t.title || 'Session view').split(' \u00b7 ')
  if (!rest.length) return label!
  const id = codeviewSession(t.ref)
  return `${label} \u00b7 ${sessionTabName(infoOf({ ...t, ref: id, title: rest.join(' \u00b7 ') }))}`
}
const termRef = (t: StageItem): boolean => t.ref.startsWith('term:')
keepPanels()
/** A bare terminal has no panel choices: its empty pane is the tab picker. */
function PickTabs({ search }: { search(): void }) { useEffect(search, []); return null } // eslint-disable-line react-hooks/exhaustive-deps

/** Secondary views (Diff, Terminal, Files) as their own Stage item, so they open through the Stage split beside the transcript. */
export const codeKinds: TabKind[] = [
  { kind: 'code', scope: 'coding', keepReplaced: true, icon: 'terminal', Icon: SessionIcon, title: (t) => (termRef(t) ? t.title || 'Terminal' : sessionTabName(infoOf(t))), tip: (t) => (termRef(t) ? undefined : [sessionTabTip(infoOf(t)), t.hint].filter(Boolean).join('\n')), component: CodeKind, launcher: (p) => (termRef(p.tab) ? <PickTabs {...p} /> : <Suspense fallback={fb}><Launcher {...p} /></Suspense>), escBack: (t, from) => !termRef(t) && escToComposer(t.id, from) },
  { kind: 'terminal', icon: 'terminal', title: (t) => t.title || 'Terminal', component: (p: TabViewProps) => <Suspense fallback={fb}><TerminalTab {...p} /></Suspense>, onClose: (t) => closeHomeShell(t.ref) },
  { kind: 'codeview', scope: 'coding', icon: 'file', title: viewTitle, tip: (t) => t.title, component: (p: TabViewProps) => <Suspense fallback={fb}><ViewTab {...p} /></Suspense> },
]
