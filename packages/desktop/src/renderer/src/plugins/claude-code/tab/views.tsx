import { lazy, Suspense } from 'react'
import { Spinner } from '../../../ui'
import { PullRequests } from './PullRequests'
import { registerSecondaryView } from './index'

// Lazy: the diff and xterm code load when a view first opens, not with the Stage.
const Diff = lazy(() => import('../CodeDiff').then((m) => ({ default: m.CodeDiff })))
const Term = lazy(() => import('./Terminal'))
const Files = lazy(() => import('./Files'))
const fb = <Spinner label="Loading…" />

/** Diff: the existing read-only CodeDiff. */
registerSecondaryView({ id: 'diff', label: 'Diff', Component: ({ session }) => <Suspense fallback={fb}><Diff id={session.id} title={session.title} agentId={session.agentId} /></Suspense> })
/** Terminal (open to everyone, as T3's is): watch the session's own terminal, or the owner's shells and script runs in its worktree (Terminal.tsx). */
registerSecondaryView({ id: 'terminal', label: 'Terminal', Component: (c) => <Suspense fallback={fb}><Term {...c} /></Suspense> })
/** Files: the worktree as a read-only tree with a preview (Files.tsx). */
registerSecondaryView({ id: 'files', label: 'Files', Component: (c) => <Suspense fallback={fb}><Files {...c} /></Suspense> })
/** Pull request: the session's linked pull requests (Details shows the same list). */
registerSecondaryView({ id: 'pr', label: 'Pull request', Component: ({ session }) => <div className="stage-panel"><PullRequests s={session} /></div> })
