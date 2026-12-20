import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { pullsApi, type Method, type PullsConfig } from './api'

const METHODS = [{ value: 'squash', label: 'Squash and merge' }, { value: 'merge', label: 'Create a merge commit' }, { value: 'rebase', label: 'Rebase and merge' }]
const MODES = [{ value: 'off', label: 'Off: use this computer' }, { value: 'read', label: 'Read pull requests there' }, { value: 'act', label: 'Read and act there' }]

/** Default merge method (with a per-repository override) and which paired computer, if any, reads or acts on pull requests (off by default). */
export function PullsSettings() {
  const [c, setC] = useState<PullsConfig | null>(null)
  const [machines, setMachines] = useState<{ id: string; label: string }[]>([])
  const [repo, setRepo] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void pullsApi.config().then((r) => { setC(r.config); setMachines(r.machines) }).catch(() => {}) }, [])
  if (!c) return null
  const save = (next: PullsConfig) => { setErr(null); setC(next); pullsApi.putConfig(next).then((r) => setC(r.config)).catch((e) => setErr(errText(e))) }
  const repos = Object.keys(c.repoMethods)
  return (
    <section className="stack gap-3" aria-label="Pull requests">
      <h3 className="code-group">Pull requests</h3>
      {err && <Banner kind="error">{err}</Banner>}
      <SettingRow setting="pulls.merge-method" label="Pull request merge method" desc="How Merge on the Pull requests page joins a branch. A repository can have its own.">
        {(id) => <Select id={id} label="Default merge method" value={c.mergeMethod} options={METHODS} onChange={(v) => save({ ...c, mergeMethod: v as Method })} />}
      </SettingRow>
      {repos.map((r) => (
        <SettingRow key={r} label={r} desc="This repository's merge method.">
          {() => <Select label={`${r} merge method`} value={c.repoMethods[r]!} options={[...METHODS, { value: '', label: 'Use the default' }]} onChange={(v) => { const { [r]: _x, ...rest } = c.repoMethods; save({ ...c, repoMethods: v ? { ...rest, [r]: v as Method } : rest }) }} />}
        </SettingRow>
      ))}
      <div className="row gap">
        <input className="input mono grow" aria-label="Repository for its own merge method" placeholder="owner/repo" value={repo} onChange={(e) => setRepo(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!/^[\w.-]+\/[\w.-]+$/.test(repo)} onClick={() => { save({ ...c, repoMethods: { ...c.repoMethods, [repo]: c.mergeMethod } }); setRepo('') }}>Add repository</Button>
      </div>
      <SettingRow setting="pulls.routing" label="Read pull requests on another computer" desc="Run gh on a paired computer that is signed in to GitHub, so this one needs no sign-in. Credentials stay there. Off by default.">
        {() => (
          <>
            <Select label="Computer" value={c.machineId} placeholder="Choose a computer" options={machines.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => save({ ...c, machineId: v, mode: c.mode === 'off' ? 'read' : c.mode })} disabled={machines.length === 0} />
            <Select label="What it does" value={c.mode} options={MODES} onChange={(v) => save({ ...c, mode: v as PullsConfig['mode'] })} />
          </>
        )}
      </SettingRow>
    </section>
  )
}
