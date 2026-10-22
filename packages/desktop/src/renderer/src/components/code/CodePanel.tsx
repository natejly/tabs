import type { CodeSession } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi } from '../../lib/code/api'
import { codeStore } from '../../lib/code/store'
import { isLive, stateBadge, stateLabel, usd } from '../../lib/code/text'
import { Banner } from '../../ui'
import { useCode, useCodeConfig, usePanelOpen, usePoll } from './hooks'
import { MergeQueue } from './MergeQueue'
import { NewSessionDialog } from './NewSessionDialog'
import { ReposSettings } from './ReposSettings'

type Tab = 'sessions' | 'merges' | 'repos'
const TABS: { id: Tab; label: string }[] = [{ id: 'sessions', label: 'Sessions' }, { id: 'merges', label: 'Merge queue' }, { id: 'repos', label: 'Repos' }]

/** Panel item `{ type: 'code', id: 'home' }`: sessions, the merge queue and the repo settings. */
export function CodePanel() {
  usePanelOpen()
  const [tab, setTab] = useState<Tab>('sessions')
  const [dialog, setDialog] = useState<{ prompt?: string; agentId?: string } | null>(null)
  const { newRequest } = useCode()
  useEffect(() => {
    if (!newRequest) return
    setDialog({ prompt: newRequest.prompt, agentId: newRequest.agentId })
    setTab('sessions')
    codeStore.clearNew()
  }, [newRequest])
  return (
    <div className="code-page">
      <header className="mt-head">
        <h2 className="truncate">Claude Code</h2>
        <button type="button" className="btn primary sm" onClick={() => setDialog({})}>New session</button>
      </header>
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <div className="code-body">
        {tab === 'sessions' && <Sessions onNew={() => setDialog({})} onRepos={() => setTab('repos')} />}
        {tab === 'merges' && <MergeQueue />}
        {tab === 'repos' && <ReposSettings />}
      </div>
      {dialog && <NewSessionDialog init={dialog} onClose={() => setDialog(null)} onRepos={() => { setDialog(null); setTab('repos') }} />}
    </div>
  )
}

function Sessions({ onNew, onRepos }: { onNew(): void; onRepos(): void }) {
  const { openBeside } = useApp()
  const { data, err, reload } = usePoll(codeApi.sessions, 1500)
  const { config } = useCodeConfig()
  const [stopErr, setStopErr] = useState<string | null>(null)
  const label = (s: CodeSession) => config?.repos.find((r) => r.id === s.repoId)?.label ?? s.repoId
  const stop = async (s: CodeSession) => { setStopErr(null); try { await codeApi.stop(s.id); await reload() } catch (e) { setStopErr(errText(e)) } }
  if (!data) return err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <p className="hint">Loading sessions…</p>
  const by = (f: (s: CodeSession) => boolean) => data.filter(f).sort((a, b) => b.createdAt - a.createdAt)
  const groups: { name: string; rows: CodeSession[] }[] = [
    { name: 'Active', rows: by(isLive) }, { name: 'Queued', rows: by((s) => s.state === 'queued') }, { name: 'Finished', rows: by((s) => !isLive(s) && s.state !== 'queued') },
  ]
  const row = (s: CodeSession) => (
    <li key={s.id} className="code-row">
      <div className="grow stack">
        <strong className="truncate">{s.title}</strong>
        <span className="hint truncate">{label(s)}{s.branch ? ` · ${s.branch}` : ''}{s.step && isLive(s) ? ` · ${s.step}` : ''} · {usd(s.costUsd)}</span>
      </div>
      <span className={`badge ${stateBadge(s.state)}`}>{stateLabel(s)}</span>
      <button type="button" className="btn sm" onClick={() => openBeside({ type: 'code', id: s.id, title: s.title })}>Open</button>
      {(isLive(s) || s.state === 'queued') && <button type="button" className="btn sm danger" onClick={() => void stop(s)}>Stop</button>}
    </li>
  )
  return (
    <div className="stack gap-3">
      {config && config.repos.length === 0 && (
        <div className="banner info" role="status"><div className="banner-text">Add a repo first.</div><div className="banner-actions"><button type="button" className="btn sm" onClick={onRepos}>Repos</button></div></div>
      )}
      {stopErr && <p className="error-text" role="alert">{stopErr}</p>}
      {data.length === 0 && <p className="hint">No sessions yet. <button type="button" className="btn sm" onClick={onNew}>New session</button></p>}
      {groups.filter((g) => g.rows.length).map((g) => (
        <section key={g.name} className="stack gap-1">
          <h3 className="code-group">{g.name} <span className="muted tnum">{g.rows.length}</span></h3>
          <ul className="code-list">{g.rows.map(row)}</ul>
        </section>
      ))}
      <p className="hint">Tip: chatting with the Bot that owns a waiting session skips its approval card. Start sessions from a dedicated Bot to avoid that.</p>
    </div>
  )
}
