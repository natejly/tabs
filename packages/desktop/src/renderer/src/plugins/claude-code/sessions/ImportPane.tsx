import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Agent, CodeSession, NativeListing, NativeSession, NativeTranscript } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { notifyError, useApp } from '../../../context'
import { formatRelative } from '../../../lib/format'
import { Button, EmptyState, Select, Skeleton, useNow } from '../../../ui'
import { codeApi } from '../api'

const WHO = { 'claude-code': 'Claude Code', codex: 'Codex' } as const
const key = (s: Pick<NativeSession, 'engine' | 'id'>) => `${s.engine}:${s.id}`

/**
 * Import: the owner's own Claude Code and Codex sessions for an approved repo, listed read-only. A preview shows the transcript as plain text (everything in it is
 * untrusted data, already cleaned by the server, and drawn as text only). Adopt makes a Boathouse session that resumes it in its own history; nothing runs until you write to it.
 */
export function ImportPane({ agent, onBack, onOpen }: { agent: Agent; onBack(): void; onOpen(s: CodeSession): void }) {
  const now = useNow(60_000)
  const { toast } = useApp()
  const [repos, setRepos] = useState<{ value: string; label: string }[] | null>(null)
  const [repo, setRepo] = useState('')
  const [list, setList] = useState<NativeListing | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [view, setView] = useState<NativeTranscript | 'loading' | 'failed' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { void codeApi.config().then((c) => { const r = c.repos.map((x) => ({ value: x.id, label: x.label })); setRepos(r); setRepo((cur) => cur || r[0]?.value || '') }).catch(() => setRepos([])) }, [])
  const load = useCallback(() => {
    if (!repo) return
    setList(null); setErr(null); setOpen(null)
    codeApi.nativeSessions(repo).then(setList).catch((e) => setErr(e instanceof Error ? e.message : 'Could not read the sessions'))
  }, [repo])
  useEffect(load, [load])
  const preview = (s: NativeSession) => {
    if (open === key(s)) { setOpen(null); return }
    setOpen(key(s)); setView('loading')
    codeApi.nativeTranscript(s.engine, s.id).then(setView).catch(() => setView('failed'))
  }
  const adopt = (s: NativeSession) => {
    setBusy(key(s))
    codeApi.adopt(s.engine, s.id, repo, agent.id).then((r) => { if (r.warning) toast(r.warning, { ms: 12_000 }); onOpen(r.session) }).catch(notifyError).finally(() => setBusy(null))
  }
  const sessions = list?.sessions ?? []
  return (
    <div className="ss" data-testid="import-pane">
      <div className="ss-top">
        <Button variant="ghost" size="sm" icon="chevron" className="ss-back" onClick={onBack} aria-label="Back to coding">Coding</Button>
        <h3 className="pane-title">Import from Claude Code / Codex</h3>
        <p className="hint">Sessions you already ran in a terminal. You choose which to bring in; they keep their own history and run here only when you write to them.</p>
        {repos && repos.length > 0 && <Select label="Project" value={repo} options={repos} onChange={setRepo} />}
      </div>
      {repos && !repos.length && <EmptyState title="No approved project yet" desc={`Approve a repo first (your Bot asks, or add one in ${SETTINGS_PATHS.claudeCode}), then its earlier sessions show up here.`} />}
      {err && <p className="hint" role="alert">{err}</p>}
      {repo && !list && !err && <Skeleton lines={4} />}
      {list && !sessions.length && <EmptyState title="No earlier sessions found" desc={`Nothing from Claude Code or Codex was run inside ${list.repo.label}.`} />}
      <ul className="list compact" data-testid="import-list">
        {sessions.map((s) => (
          <li key={key(s)} className="item-col pane-tile ss-imp" data-native={s.id} data-engine={s.engine}>
            <div className="ss-imp-head">
              <span className="ss-main">
                <span className="truncate item-title" title={s.title}>{s.title}</span>
                <span className="hint truncate">{[WHO[s.engine], s.branch, `${s.messages}${s.approx ? '+' : ''} ${s.messages === 1 ? 'message' : 'messages'}`, formatRelative(s.updatedAt, now), ...(s.recent ? ['active a moment ago: it continues as a copy'] : [])].join(' · ')}</span>
              </span>
              <Button variant="ghost" size="sm" aria-expanded={open === key(s)} onClick={() => preview(s)}>{open === key(s) ? 'Hide' : 'Preview'}</Button>
              {s.adopted
                ? <Button size="sm" onClick={() => void codeApi.session(s.adopted!).then(onOpen).catch(notifyError)}>Open</Button>
                : <Button size="sm" variant="primary" loading={busy === key(s)} disabled={!list!.engines[s.engine]} tip={list!.engines[s.engine] ? undefined : `${WHO[s.engine]} is not available`} onClick={() => adopt(s)}>Adopt</Button>}
            </div>
            {open === key(s) && (
              <div className="ss-view" data-testid="import-transcript" aria-label="Transcript preview">
                {view === 'loading' && <Skeleton lines={3} />}
                {view === 'failed' && <p className="hint">Could not read that transcript.</p>}
                {view && typeof view === 'object' && (
                  <>
                    {view.hidden > 0 && <p className="hint">{view.hidden} earlier messages not shown.</p>}
                    {view.messages.map((m, i) => (
                      <div key={i} className="ss-msg" data-role={m.role}><span className="ss-role">{m.role === 'user' ? 'You' : WHO[s.engine]}</span><pre>{m.text}</pre></div>
                    ))}
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
