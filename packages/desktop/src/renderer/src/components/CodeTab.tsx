import { OpenInEditor } from './OpenInEditor'
import { engineLabel } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { terminalsApi, type CodingTerminal } from '../plugins/coding/api'
import { usePanelOpen, usePoll } from '../plugins/coding/hooks'
import { TermView } from '../plugins/coding/TermView'
import type { TabViewProps } from '../lib/tabKinds'
import { stageDispatch } from '../lib/stage'
import { Banner, Button, EmptyState, Spinner } from '../ui'
import { t } from '../../../shared/i18n'

const STATE_WORD: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Needs you', idle: 'Idle', stopped: 'Stopped', failed: 'Failed', ended: 'Ended' }

/**
 * The `code` kind: a coding session (a `cli` task, or a bare coding terminal as `term:<id>`) as a tab. Watch-only until Take over, which is the only thing that
 * passes `onData`, so typing never reaches the CLI by accident. Closing the tab never stops the session; Stop does.
 */
export function CodeTab({ tab }: TabViewProps) {
  usePanelOpen()
  const bare = tab.ref.startsWith('term:')
  const id = bare ? tab.ref.slice(5) : tab.ref
  const run = usePoll(() => (bare ? Promise.resolve(null) : codeApi.session(id)), bare ? null : 3000, id)
  const agentId = run.data?.agentId ?? tab.botId
  const terms = usePoll<CodingTerminal[]>(() => terminalsApi.list(agentId), 4000, agentId)
  const entry = terms.data?.find((t) => t.id === id)
  const live = bare ? !!entry?.live : !!run.data?.live
  const interactive = !!entry?.interactive
  const hint = run.data ? `${engineLabel(run.data)} · ${run.data.repoId}` : undefined // the tab is named by the task; where it runs is the tooltip
  useEffect(() => { if (hint) stageDispatch({ t: 'patch', id: tab.id, patch: { hint } }) }, [hint, tab.id])
  const [taken, setTaken] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (taken && !(live && interactive)) setTaken(false) }, [taken, live, interactive]) // the session ended or lost its pty: back to watching (never silently typing again when it returns)
  const load = useCallback((after: number) => (bare ? terminalsApi.term(id, after) : codeApi.term(id, after)), [bare, id])
  const open = useCallback(() => terminalsApi.socket(id), [id])
  const chain = useRef<Promise<unknown>>(Promise.resolve()) // keystrokes go one request at a time, in order
  const send = useCallback((d: string) => { chain.current = chain.current.then(() => terminalsApi.input(id, d)).catch(() => {}) }, [id])
  const size = useCallback((c: number, r: number) => { void terminalsApi.resize(id, c, r).catch(() => {}) }, [id])
  if (!bare && !run.data) return <div className="stage-panel">{run.err ? <Banner kind="error" onRetry={() => void run.reload()}>{run.err}</Banner> : <Spinner label={t('Loading…')} />}</div>
  if (bare && terms.data && !entry) return <div className="stage-panel"><EmptyState title={t('This session is gone')} /></div>
  const state = bare ? (live ? 'running' : 'ended') : run.data!.state
  const cwd = run.data?.cwd
  const stop = () => { setErr(null); void codeApi.stop(id).then(() => run.reload()).catch((e) => setErr(errText(e))) }
  return (
    <div className="code-tab" data-testid="code-tab" data-taken={taken || undefined}>
      <div className="code-tab-head">
        <span className={`cs-dot ${state}`} aria-hidden="true" />
        <span className="grow truncate code-tab-title" title={hint}>{tab.title}</span>
        <span className="hint">{STATE_WORD[state] ?? state}</span>
        {live && interactive && (taken
          ? <Button size="sm" onClick={() => setTaken(false)}>{t('Done')}</Button>
          : <Button size="sm" variant="primary" onClick={() => setTaken(true)}>{t('Take over')}</Button>)}
        {!bare && live && <Button size="sm" onClick={stop}>{t('Stop')}</Button>}
        {cwd && typeof window.desktop?.openInEditor === 'function' && <OpenInEditor file={cwd} />}
      </div>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="code-tab-term">
        <TermView key={String(interactive)} load={load} open={interactive ? open : undefined} onData={taken && live && interactive ? send : undefined} onResize={taken && interactive ? size : undefined} />
      </div>
      {live && !interactive && <p className="hint code-tab-note">{t('You can watch this session. It can\'t be typed into.')}</p>}
    </div>
  )
}
