import { SETTINGS_PATHS } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { pullsApi, type Method, type PullsConfig } from './api'
import { t } from '../../../../shared/i18n'

const METHODS = [{ value: 'squash', get label() { return t('Squash and merge') } }, { value: 'merge', get label() { return t('Create a merge commit') } }, { value: 'rebase', get label() { return t('Rebase and merge') } }]
const MODES = [{ value: 'off', get label() { return t('Off: use this computer') } }, { value: 'read', get label() { return t('Read pull requests there') } }, { value: 'act', get label() { return t('Read and act there') } }]

/** The pull request settings; each change is written over the latest stored ones, so the rows below never undo each other. */
function usePullsConfig() {
  const [c, setC] = useState<PullsConfig | null>(null)
  const [machines, setMachines] = useState<{ id: string; label: string }[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void pullsApi.config().then((r) => { setC(r.config); setMachines(r.machines) }).catch(() => {}) }, [])
  const save = (edit: (c: PullsConfig) => PullsConfig) => {
    setErr(null)
    setC((x) => x && edit(x))
    pullsApi.config().then((r) => pullsApi.putConfig(edit(r.config))).then((r) => setC(r.config)).catch((e) => setErr(errText(e)))
  }
  return { c, machines, save, err }
}

/** The default merge method. */
export function MergeMethodRow() {
  const { c, save, err } = usePullsConfig()
  if (!c) return null
  return (
    <>
      <SettingRow setting="pulls.merge-method" label={t('Pull request merge method')} desc={t('How Merge on the Pull requests page joins a branch.')}>
        {(id) => <Select id={id} label={t('Default merge method')} value={c.mergeMethod} options={METHODS} onChange={(v) => save((x) => ({ ...x, mergeMethod: v as Method }))} />}
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** A repository's own merge method, and which paired computer, if any, reads or acts on pull requests (off by default). */
export function PullsMoreRows() {
  const { c, machines, save, err } = usePullsConfig()
  const [repo, setRepo] = useState('')
  if (!c) return null
  return (
    <>
      <SettingRow setting="pulls.repo-methods" label={t('Merge method by repository')} desc={t('For one repository. A project override in {where} still wins.', { where: SETTINGS_PATHS.newSessions })} block>
        {() => (
          <div className="stack gap-2">
            {Object.keys(c.repoMethods).map((r) => (
              <div key={r} className="row gap"><span className="mono grow">{r}</span>
                <Select label={`${r} merge method`} value={c.repoMethods[r]!} options={[...METHODS, { value: '', label: t('Use the default') }]} onChange={(v) => save((x) => { const { [r]: _x, ...rest } = x.repoMethods; return { ...x, repoMethods: v ? { ...rest, [r]: v as Method } : rest } })} />
              </div>
            ))}
            <div className="row gap">
              <input className="input mono grow" aria-label={t('Repository for its own merge method')} placeholder={t('owner/repo')} value={repo} onChange={(e) => setRepo(e.target.value)} />
              <Button size="sm" variant="secondary" disabled={!/^[\w.-]+\/[\w.-]+$/.test(repo)} onClick={() => { save((x) => ({ ...x, repoMethods: { ...x.repoMethods, [repo]: x.mergeMethod } })); setRepo('') }}>{t('Add repository')}</Button>
            </div>
          </div>
        )}
      </SettingRow>
      <SettingRow setting="pulls.routing" label={t('Read pull requests remotely')} desc={t('Use a paired computer that is signed in to GitHub.')}>
        {() => (
          <>
            <Select label={t('Computer')} value={c.machineId} placeholder={t('Choose a computer')} options={machines.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => save((x) => ({ ...x, machineId: v, mode: x.mode === 'off' ? 'read' : x.mode }))} disabled={machines.length === 0} />
            <Select label={t('What it does')} value={c.mode} options={MODES} onChange={(v) => save((x) => ({ ...x, mode: v as PullsConfig['mode'] }))} />
          </>
        )}
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}
