import { useState } from 'react'
import { errText } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { Button, Dialog, Field, Select } from '../ui'
import type { CodeConfig } from '@boathouse/protocol'

export type AddProjectMode = 'clone' | 'create' | 'publish'
const COPY = {
  clone: { title: 'Clone a repository', label: 'Repository URL', hint: 'https://github.com/owner/repo, git@host:owner/repo, or owner/repo for GitHub', go: 'Clone' },
  create: { title: 'New project', label: 'Name', hint: 'A new git folder with a README and a first commit', go: 'Create' },
  publish: { title: 'Publish to GitHub', label: '', hint: 'Creates the repository with gh, adds origin and pushes. Unverified without a signed-in gh.', go: 'Publish' },
} as const

/** The three Add-a-project dialogs (P25). `repoId` is the project to publish. Done gets the new config (clone, create) or undefined (publish). */
export function AddProjectDialog({ mode, repoId, onDone, onClose }: { mode: AddProjectMode; repoId?: string; onDone(cfg?: CodeConfig & { repoId: string }): void; onClose(): void }) {
  const c = COPY[mode]
  const [text, setText] = useState('')
  const [vis, setVis] = useState<'private' | 'public'>('private')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setErr(null)
    try {
      if (mode === 'publish') { await codeApi.publishRepo(repoId!, vis); onDone() }
      else onDone(await (mode === 'clone' ? codeApi.cloneRepo(text) : codeApi.createRepo(text)))
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={c.title} size="sm" onClose={busy ? () => undefined : onClose} footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={mode !== 'publish' && !text.trim()} onClick={() => void go()}>{c.go}</Button></>}>
      <p className="ncs-note">{c.hint}</p>
      {mode === 'publish'
        ? <Select label="Visibility" value={vis} options={[{ value: 'private', label: 'Private' }, { value: 'public', label: 'Public' }]} onChange={(v) => setVis(v as 'private' | 'public')} />
        : <Field label={c.label}>{(id) => <input id={id} autoFocus value={text} maxLength={500} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim() && !busy) void go() }} />}</Field>}
      {busy && mode === 'clone' && <p className="ncs-note" role="status">Cloning. Large repositories can take a few minutes.</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
    </Dialog>
  )
}
