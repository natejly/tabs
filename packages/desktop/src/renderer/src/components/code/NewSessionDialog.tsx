import { useEffect, useMemo, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi, type CodeWorktree } from '../../lib/code/api'
import { slugBranch } from '../../lib/code/text'
import { Field, Modal } from '../../ui'
import { ModelSelect, useProviders } from '../ModelSelect'
import { codeStore } from '../../lib/code/store'
import { useCodeConfig } from './hooks'
import { useLowMemoryConfirm } from './LowMemoryConfirm'

/** Start a session: repo, where it runs, Bot, model and the brief. */
export function NewSessionDialog({ init, onClose, onRepos }: { init: { prompt?: string; agentId?: string }; onClose(): void; onRepos(): void }) {
  const { agents, openBeside } = useApp()
  const { config } = useCodeConfig()
  const { list: providers } = useProviders()
  const bots = agents.filter((a) => a.kind === 'bot')
  const main = bots.find((a) => a.isMain) ?? bots[0]
  const [repoId, setRepoId] = useState('')
  const [where, setWhere] = useState('new')
  const [worktrees, setWorktrees] = useState<CodeWorktree[]>([])
  const [title, setTitle] = useState('')
  const [branch, setBranch] = useState<string | null>(null) // null = follow the title
  const [agentId, setAgentId] = useState(init.agentId ?? '')
  const [model, setModel] = useState('')
  const [prompt, setPrompt] = useState(init.prompt ?? '')
  const { run, dialog } = useLowMemoryConfirm()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { if (config && !repoId) setRepoId(config.repos[0]?.id ?? '') }, [config, repoId])
  useEffect(() => { if (config && !agentId) setAgentId(bots.find((a) => a.id === config.defaultAgentId)?.id ?? main?.id ?? '') }, [config, agentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setWhere('new'); setWorktrees([])
    if (repoId) codeApi.worktrees(repoId).then(setWorktrees).catch(() => setWorktrees([]))
  }, [repoId])

  const suggested = useMemo(() => slugBranch(title || prompt), [title, prompt])
  const branchValue = branch ?? suggested
  const anthropic = useMemo(() => (providers ?? []).filter((p) => p.id === 'anthropic'), [providers])
  const repos = config?.repos ?? []
  const ok = !!repoId && !!prompt.trim() && !busy && (where !== 'new' || !!branchValue)

  const start = async () => {
    setBusy(true); setErr(null)
    try {
      const s = await run((confirm) => codeApi.start({
        repoId, worktree: where, prompt: prompt.trim(),
        ...(where === 'new' ? { branch: branchValue } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(agentId ? { agentId } : {}),
        ...(model ? { model: model.replace(/^anthropic:/, '') } : {}), // the SDK takes the bare Claude id
        ...(confirm ? { confirm } : {}),
      }))
      if (!s) { setBusy(false); return } // declined the low-memory prompt
      void codeStore.refresh()
      openBeside({ type: 'code', id: s.id, title: s.title })
      onClose()
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }

  return (
    <Modal title="New coding session" onClose={onClose} footer={
      <>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={!ok} aria-busy={busy} onClick={() => void start()}>Start</button>
      </>
    }>
      <div className="stack gap-3">
        {config && repos.length === 0 && (
          <div className="banner warn" role="status"><div className="banner-text">Add a repo in the Repos tab first.</div><div className="banner-actions"><button type="button" className="btn sm" onClick={onRepos}>Repos</button></div></div>
        )}
        <Field label="Repo">
          {(id) => <select id={id} value={repoId} onChange={(e) => setRepoId(e.target.value)}>{repos.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>}
        </Field>
        <Field label="Where">
          {(id) => (
            <select id={id} value={where} onChange={(e) => setWhere(e.target.value)}>
              <option value="new">New worktree</option>
              <option value="none">Repo checkout</option>
              {worktrees.map((w) => <option key={w.path} value={w.path}>{w.branch || w.path}{w.branch ? ` (${w.path})` : ''}</option>)}
            </select>
          )}
        </Field>
        <Field label="Title (optional)">{(id) => <input id={id} value={title} placeholder="Defaults to the start of the prompt" onChange={(e) => setTitle(e.target.value)} />}</Field>
        {where === 'new' && <Field label="Branch name">{(id) => <input id={id} className="mono" value={branchValue} maxLength={64} onChange={(e) => setBranch(e.target.value)} />}</Field>}
        <Field label="Bot">
          {(id) => <select id={id} value={agentId} onChange={(e) => setAgentId(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        </Field>
        <Field label="Model">{(id) => <ModelSelect id={id} list={anthropic} value={model} onChange={setModel} none="SDK default" />}</Field>
        <Field label="Prompt">{(id) => <textarea id={id} rows={5} value={prompt} placeholder="What should it do?" onChange={(e) => setPrompt(e.target.value)} />}</Field>
        {err && <div className="error-text" role="alert">{err}</div>}
      </div>
      {dialog}
    </Modal>
  )
}
