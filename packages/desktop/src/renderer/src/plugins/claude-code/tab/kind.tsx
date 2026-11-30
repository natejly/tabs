import { lazy, Suspense } from 'react'
import { CodeTab } from '../../../components/CodeTab'
import type { TabKind, TabViewProps } from '../../../lib/tabKinds'
import { Spinner } from '../../../ui'
import './views'
import { closeHomeShell } from './homeShell'

const SessionTab = lazy(() => import('./CodeSessionTab').then((m) => ({ default: m.CodeSessionTab })))
const TerminalTab = lazy(() => import('./TerminalTab').then((m) => ({ default: m.TerminalTab })))
const ViewTab = lazy(() => import('./ViewTab').then((m) => ({ default: m.ViewTab })))
const fb = <div className="stage-panel"><Spinner label="Loading…" /></div>

/** `code` kind: a session is the owner's coding tab; a bare coding terminal (`term:<id>`) keeps the watch-only terminal. */
const CodeKind = (p: TabViewProps) => (p.tab.ref.startsWith('term:') ? <CodeTab {...p} /> : <Suspense fallback={fb}><SessionTab {...p} /></Suspense>)

/** Secondary views (Diff, Terminal, Files) as their own Stage item, so they open through the Stage split beside the transcript. */
export const codeKinds: TabKind[] = [
  { kind: 'code', icon: 'terminal', title: (t) => t.title || 'Coding session', component: CodeKind },
  { kind: 'terminal', icon: 'terminal', title: (t) => t.title || 'Terminal', component: (p: TabViewProps) => <Suspense fallback={fb}><TerminalTab {...p} /></Suspense>, onClose: (t) => closeHomeShell(t.ref) },
  { kind: 'codeview', icon: 'file', title: (t) => t.title || 'Session view', component: (p: TabViewProps) => <Suspense fallback={fb}><ViewTab {...p} /></Suspense> },
]
