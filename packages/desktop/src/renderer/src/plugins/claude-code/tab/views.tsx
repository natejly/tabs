import { lazy, Suspense } from 'react'
import { Spinner } from '../../../ui'
import { registerSecondaryView } from './index'

// Lazy: the diff and xterm code load when a view first opens, not with the Stage.
const Diff = lazy(() => import('../CodeDiff').then((m) => ({ default: m.CodeDiff })))
const Term = lazy(() => import('./legacyTerm'))
const fb = <Spinner label="Loading…" />

/** Diff: the existing read-only CodeDiff. */
registerSecondaryView({ id: 'diff', label: 'Diff', Component: ({ session }) => <Suspense fallback={fb}><Diff id={session.id} /></Suspense> })
/** Terminal: the session's existing pty/scrollback until the Terminal PR registers its own under the same id (it replaces this one). */
registerSecondaryView({ id: 'terminal', label: 'Terminal', Component: (c) => <Suspense fallback={fb}><Term {...c} /></Suspense> })
