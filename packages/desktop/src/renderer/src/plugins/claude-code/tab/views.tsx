import { lazy, Suspense } from 'react'
import { Spinner } from '../../../ui'
import { PullRequests } from './PullRequests'
import { registerSecondaryView } from './index'
import { t } from '../../../../../shared/i18n'

// Lazy: the diff and xterm code load when a view first opens, not with the Stage.
const Diff = lazy(() => import('../CodeDiff').then((m) => ({ default: m.CodeDiff })))
const Guide = lazy(() => import('./GuideView'))
const Term = lazy(() => import('./Terminal'))
const Files = lazy(() => import('./Files'))
const fb = <Spinner label={t('Loading…')} />

/** Diff: the existing read-only CodeDiff. */
registerSecondaryView({ id: 'diff', get label() { return t('Diff') }, Component: ({ session }) => <Suspense fallback={fb}><Diff id={session.id} title={session.title} agentId={session.agentId} /></Suspense> })
/** Guide: the order to read the branch's changes in, written when the owner asks. */
registerSecondaryView({ id: 'guide', get label() { return t('Guide') }, Component: (c) => <Suspense fallback={fb}><Guide {...c} /></Suspense> })
/** Terminal (open to everyone, as T3's is): watch the session's own terminal, or the owner's shells and script runs in its worktree (Terminal.tsx). */
registerSecondaryView({ id: 'terminal', get label() { return t('Terminal') }, Component: (c) => <Suspense fallback={fb}><Term {...c} /></Suspense> })
/** Files: the worktree as a read-only tree with a preview (Files.tsx). */
registerSecondaryView({ id: 'files', get label() { return t('Files') }, Component: (c) => <Suspense fallback={fb}><Files {...c} /></Suspense> })
/** Pull request: the session's linked pull requests (Details shows the same list). */
registerSecondaryView({ id: 'pr', get label() { return t('Pull request') }, Component: ({ session }) => <div className="stage-panel"><PullRequests s={session} /></div> })
