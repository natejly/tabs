import { lazy, Suspense } from 'react'
import { Spinner } from '../../../ui'
import { registerSecondaryView } from './index'

// Lazy: the diff and xterm code load when a view first opens, not with the Stage.
const Diff = lazy(() => import('../CodeDiff').then((m) => ({ default: m.CodeDiff })))
const Term = lazy(() => import('./Terminal'))
const Files = lazy(() => import('./Files'))
const Review = lazy(() => import('./ReviewGuide'))
const fb = <Spinner label="Loading…" />

/** Diff: the existing read-only CodeDiff. */
registerSecondaryView({ id: 'diff', label: 'Diff', Component: ({ session }) => <Suspense fallback={fb}><Diff id={session.id} /></Suspense> })
/** Terminal (Dev mode only): watch the session's own terminal, or the owner's shells and script runs in its worktree (Terminal.tsx). */
registerSecondaryView({ id: 'terminal', label: 'Terminal', devOnly: true, Component: (c) => <Suspense fallback={fb}><Term {...c} /></Suspense> })
/** Files: the worktree as a read-only tree with a preview (Files.tsx). */
registerSecondaryView({ id: 'files', label: 'Files', Component: (c) => <Suspense fallback={fb}><Files {...c} /></Suspense> })
/** Review guide: measured facts for the branch, and an optional model narrative the owner asks for (ReviewGuide.tsx). */
registerSecondaryView({ id: 'review', label: 'Review guide', Component: (c) => <Suspense fallback={fb}><Review {...c} /></Suspense> })
