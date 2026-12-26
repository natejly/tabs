import { useEffect, useRef, useState } from 'react'
import { errText } from '../api'
import { codeApi, type CloneSnapshot } from '../plugins/claude-code/api'
import { Button, Dialog, Field, Select } from '../ui'
import type { CodeConfig } from '@boathouse/protocol'
import { t } from '../../../shared/i18n'

const STAGE = { connecting: 'Connecting', counting: 'Counting objects', receiving: 'Receiving objects', resolving: 'Resolving deltas', checkout: 'Checking out files' } as const
export type AddProjectMode = 'clone' | 'create' | 'publish'
const COPY = {
  clone: { get title() { return t('Clone a repository') }, get label() { return t('Repository URL') }, get hint() { return t('https://github.com/owner/repo, git@host:owner/repo, or owner/repo for GitHub') }, go: 'Clone' },
  create: { get title() { return t('New project') }, get label() { return t('Name') }, get hint() { return t('A new git folder with a README and a first commit') }, go: 'Create' },
  publish: { get title() { return t('Publish to GitHub') }, label: '', get hint() { return t('Creates a repository on GitHub and pushes this project to it. GitHub must be signed in on this computer.') }, go: 'Publish' },
} as const

/** The three Add-a-project dialogs (P25). `repoId` is the project to publish. Done gets the new config (clone, create) or undefined (publish). */
export function AddProjectDialog({ mode, repoId, onDone, onClose }: { mode: AddProjectMode; repoId?: string; onDone(cfg?: CodeConfig & { repoId: string }): void; onClose(): void }) {
  const c = COPY[mode]
  const [text, setText] = useState('')
  const [vis, setVis] = useState<'private' | 'public'>('private')
  const [remote, setRemote] = useState<'' | 'private' | 'public'>('')
  const [job, setJob] = useState<CloneSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const [gh, setGh] = useState<{ name: string; description: string; private: boolean }[]>([])
  useEffect(() => () => { alive.current = false }, [])
  useEffect(() => { if (mode === 'clone') void codeApi.githubRepos().then((r) => { if (alive.current) setGh(r) }).catch(() => {}) }, [mode])
  // A clone runs on the server; poll it until it ends, then hand the refreshed config back.
  const watch = async (first: CloneSnapshot) => {
    let j = first; setJob(j)
    while (alive.current && j.phase === 'running') { await new Promise((r) => setTimeout(r, 600)); j = (await codeApi.cloneStatus(j.id)) ?? { ...j, phase: 'failed', error: 'The clone is gone (the server restarted).' }; if (alive.current) setJob(j) }
    if (j.phase === 'done' && alive.current) onDone({ ...(await codeApi.config()), repoId: j.repoId! })
    else setBusy(false)
  }
  const retry = async () => { setErr(null); setBusy(true); try { await watch(await codeApi.retryClone(job!.id)) } catch (e) { setErr(errText(e)); setBusy(false) } }
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setErr(null)
    try {
      if (mode === 'publish') { await codeApi.publishRepo(repoId!, vis); onDone() }
      else if (mode === 'clone') await watch(await codeApi.cloneRepo(text))
      else onDone(await codeApi.createRepo(text, remote || undefined))
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={c.title} size="sm" onClose={busy && !job ? () => undefined : onClose} footer={<><Button variant="ghost" disabled={busy && !job} onClick={() => { if (job?.phase === 'running') void codeApi.cancelClone(job.id).catch(() => {}); onClose() }}>{t('Cancel')}</Button>{job && (job.phase === 'failed' || job.phase === 'cancelled') ? <Button variant="primary" onClick={() => void retry()}>{t('Retry')}</Button> : <Button variant="primary" loading={busy} disabled={mode !== 'publish' && !text.trim()} onClick={() => void go()}>{c.go}</Button>}</>}>
      <p className="ncs-note">{c.hint}</p>
      {mode === 'publish'
        ? <Field label={t('Visibility')}>{(id) => <Select id={id} label={t('Visibility')} value={vis} options={[{ value: 'private', label: t('Private') }, { value: 'public', label: t('Public') }]} onChange={(v) => setVis(v as 'private' | 'public')} />}</Field>
        : <Field label={c.label}>{(id) => <input id={id} autoFocus value={text} maxLength={500} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim() && !busy) void go() }} />}</Field>}
      {mode === 'clone' && gh.length > 0 && !job && <Field label={t('From GitHub')}>{(id) => <Select id={id} label={t('From GitHub')} value="" options={[{ value: '', label: t('Pick one of your repositories') }, ...gh.map((r) => ({ value: r.name, label: `${r.name}${r.private ? ' (private)' : ''}` }))]} onChange={(v) => setText(v)} />}</Field>}
      {mode === 'create' && <Field label={t('GitHub repository')}>{(id) => <Select id={id} label={t('GitHub repository')} value={remote} options={[{ value: '', label: t('None, local only') }, { value: 'private', label: t('Create private repository') }, { value: 'public', label: t('Create public repository') }]} onChange={(v) => setRemote(v as typeof remote)} />}</Field>}
      {job?.phase === 'running' && <div role="status"><progress max={100} value={job.percent ?? undefined} style={{ width: '100%' }} /><p className="ncs-note">{t('{v0}{v1}{v2}. You can close this: Cancel stops the clone.', { v0: job.stalled ? 'Waiting for git. ' : '', v1: job.detail?.startsWith('Retrying') ? job.detail : STAGE[job.stage], v2: job.percent != null ? ` ${job.percent}%` : '' })}</p></div>}
      {job?.phase === 'cancelled' && <p className="ncs-note" role="status">{t('Clone cancelled.')}</p>}
      {job?.phase === 'failed' && <p className="error-text" role="alert">{job.error}</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
    </Dialog>
  )
}
