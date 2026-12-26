import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { schemaPatch } from '../SchemaSettings'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select, Switch } from '../../ui'
import { useListPrefs, type ListPrefs } from './sessions/listPrefs'
import { t } from '../../../../shared/i18n'

/** The Sessions list's details: project order and grouping, settling, groups and hidden tags. */
export function SessionListSettings() {
  const [prefs, set] = useListPrefs()
  const [err, setErr] = useState<string | null>(null)
  const [keep, setKeep] = useState(false)
  useEffect(() => { void api.settings().then((s) => setKeep(s.plugins?.['claude-code']?.autoSettleKeepPrs === true)).catch(() => {}) }, [])
  const putKeep = (v: boolean) => { setKeep(v); save(api.patchSettings(schemaPatch('claude-code', 'autoSettleKeepPrs', v)).then(() => {}, (e) => { setKeep(!v); throw e })) }
  const save = (p: Promise<void>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <div data-testid="session-list-settings" style={{ display: 'contents' }}>
      <SettingRow setting="coding.project-grouping" label={t('Group checkouts')} desc={t('Which checkouts show as one project.')}>
        <Select label={t('Group checkouts')} value={prefs.projectGrouping} options={[{ value: 'repository', label: t('By repository') }, { value: 'path', label: t('By repository path') }, { value: 'separate', label: t('Keep separate') }]} onChange={(v) => save(set('projectGrouping', v as typeof prefs.projectGrouping))} />
      </SettingRow>
      <SettingRow setting="coding.project-order" label={t('Project order')} desc={t('Order of project folders when grouped by project.')}>
        <Select label={t('Project order')} value={prefs.projectOrder} options={[{ value: 'updated', label: t('Last activity') }, { value: 'created', label: t('Created') }, { value: 'manual', label: t('Manual') }]} onChange={(v) => save(set('projectOrder', v as ListPrefs['projectOrder']))} />
      </SettingRow>
      <SettingRow setting="coding.auto-settle-keep-prs" label={t('Keep sessions with pull requests')} desc={t('Idle settling skips a session with an open pull request.')}>
        <Switch checked={keep} label={t('Keep sessions with pull requests')} onChange={putKeep} />
      </SettingRow>
      <SettingRow setting="coding.thread-groups" label={t('Session groups')} desc={t('Named, coloured groups across projects and computers.')}>
        <Switch checked={prefs.threadGroups} label={t('Session groups')} onChange={(v) => save(set('threadGroups', v))} />
      </SettingRow>
      <SettingRow setting="coding.hide-tagged-threads" label={t('Hide tagged sessions')} desc={t('Sessions with the tags below leave every list and search.')}>
        <Switch checked={prefs.hideTaggedThreads} label={t('Hide tagged sessions')} onChange={(v) => save(set('hideTaggedThreads', v))} />
      </SettingRow>
      <SettingRow setting="coding.hidden-thread-tags" label={t('Tags to hide')} desc={t('Separate tags with commas.')}>
        <input aria-label={t('Tags to hide')} className="grow" placeholder={t('wip, later')} disabled={!prefs.hideTaggedThreads} defaultValue={prefs.hiddenThreadTags} key={prefs.hiddenThreadTags} onBlur={(e) => { const v = e.currentTarget.value; if (v !== prefs.hiddenThreadTags) save(set('hiddenThreadTags', v)) }} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </div>
  )
}
