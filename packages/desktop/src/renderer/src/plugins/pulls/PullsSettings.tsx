import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { pullsApi, type Method, type PullsConfig } from './api'
import { t } from '../../../../shared/i18n'

const METHODS = [{ value: 'squash', get label() { return t('Squash and merge') } }, { value: 'merge', get label() { return t('Create a merge commit') } }, { value: 'rebase', get label() { return t('Rebase and merge') } }]
const MODES = [{ value: 'off', get label() { return t('Off: use this computer') } }, { value: 'read', get label() { return t('Read pull requests there') } }, { value: 'act', get label() { return t('Read and act there') } }]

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
    <section className="stack gap-3" aria-label={t('Pull requests')}>
      <h3 className="code-group">{t('Pull requests')}</h3>
      {err && <Banner kind="error">{err}</Banner>}
      <SettingRow setting="pulls.merge-method" label={t('Pull request merge method')} desc={t('How Merge on the Pull requests page joins a branch. A repository can have its own.')}>
        {(id) => <Select id={id} label={t('Default merge method')} value={c.mergeMethod} options={METHODS} onChange={(v) => save({ ...c, mergeMethod: v as Method })} />}
      </SettingRow>
      {repos.map((r) => (
        <SettingRow key={r} label={r} desc={t('This repository\'s merge method.')}>
          {() => <Select label={`${r} merge method`} value={c.repoMethods[r]!} options={[...METHODS, { value: '', label: t('Use the default') }]} onChange={(v) => { const { [r]: _x, ...rest } = c.repoMethods; save({ ...c, repoMethods: v ? { ...rest, [r]: v as Method } : rest }) }} />}
        </SettingRow>
      ))}
      <div className="row gap">
        <input className="input mono grow" aria-label={t('Repository for its own merge method')} placeholder={t('owner/repo')} value={repo} onChange={(e) => setRepo(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!/^[\w.-]+\/[\w.-]+$/.test(repo)} onClick={() => { save({ ...c, repoMethods: { ...c.repoMethods, [repo]: c.mergeMethod } }); setRepo('') }}>{t('Add repository')}</Button>
      </div>
      <SettingRow setting="pulls.routing" label={t('Read pull requests on another computer')} desc={t('Run gh on a paired computer that is signed in to GitHub, so this one needs no sign-in. Credentials stay there. Off by default.')}>
        {() => (
          <>
            <Select label={t('Computer')} value={c.machineId} placeholder={t('Choose a computer')} options={machines.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => save({ ...c, machineId: v, mode: c.mode === 'off' ? 'read' : c.mode })} disabled={machines.length === 0} />
            <Select label={t('What it does')} value={c.mode} options={MODES} onChange={(v) => save({ ...c, mode: v as PullsConfig['mode'] })} />
          </>
        )}
      </SettingRow>
    </section>
  )
}
