import { useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select, Switch } from '../../ui'
import { useListPrefs, type ListPrefs } from './sessions/listPrefs'
import { t } from '../../../../shared/i18n'

/** Settings > Coding > Sessions list: how the list is laid out (by date or in project folders), how checkouts merge into one project, and thread groups. */
export function SessionListSettings() {
  const [prefs, set] = useListPrefs()
  const [err, setErr] = useState<string | null>(null)
  const save = (p: Promise<void>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <section className="stack gap-3" aria-label={t('Sessions list')} data-testid="session-list-settings">
      <h3 className="code-group">{t('Sessions list')}</h3>
      <SettingRow setting="coding.sessions-layout" label={t('Group sessions')} desc={t('By date (default), or in collapsible project folders with six sessions each.')}>
        <Select label={t('Group sessions')} value={prefs.sessionsLayout} options={[{ value: 'date', label: t('By date') }, { value: 'project', label: t('By project') }]} onChange={(v) => save(set('sessionsLayout', v as 'date' | 'project'))} />
      </SettingRow>
      <SettingRow setting="coding.project-grouping" label={t('Group checkouts')} desc={t('Checkouts of one repository, on one computer or several, show as one project. A project can override this in its settings.')}>
        <Select label={t('Group checkouts')} value={prefs.projectGrouping} options={[{ value: 'repository', label: t('By repository') }, { value: 'path', label: t('By repository path') }, { value: 'separate', label: t('Keep separate') }]} onChange={(v) => save(set('projectGrouping', v as typeof prefs.projectGrouping))} />
      </SettingRow>
      <SettingRow setting="coding.project-order" label={t('Project order')} desc={t("The order of project folders when sessions are grouped by project: by last activity (default), by creation, or your own order (each folder's menu has Move up and Move down; kept on this computer).")}>
        <Select label={t('Project order')} value={prefs.projectOrder} options={[{ value: 'updated', label: t('Last activity') }, { value: 'created', label: t('Created') }, { value: 'manual', label: t('Manual') }]} onChange={(v) => save(set('projectOrder', v as ListPrefs['projectOrder']))} />
      </SettingRow>
      <SettingRow setting="coding.working-section" label={t('Working section')} desc={t('The live sessions get their own section at the top of the list, ones that need you first. Off keeps them in the list with the rest.')}>
        <Switch checked={prefs.workingSection} label={t('Working section')} onChange={(v) => save(set('workingSection', v))} />
      </SettingRow>
      <SettingRow setting="coding.thread-groups" label={t('Thread groups (beta)')} desc={t('Named, coloured groups that keep sessions with a shared goal together across projects and computers. Off by default.')}>
        <Switch checked={prefs.threadGroups} label={t('Thread groups')} onChange={(v) => save(set('threadGroups', v))} />
      </SettingRow>
      <SettingRow setting="coding.hide-tagged-threads" label={t('Hide tagged threads')} desc={t('Off by default. On: sessions and old Bot threads carrying one of the tags below leave every list and search, along with their helper sessions and side chats. Set tags from a thread\'s menu (Tags…).')}>
        <Switch checked={prefs.hideTaggedThreads} label={t('Hide tagged threads')} onChange={(v) => save(set('hideTaggedThreads', v))} />
      </SettingRow>
      <SettingRow setting="coding.hidden-thread-tags" label={t('Tags to hide')} desc={t('Comma separated, up to 16 tags of 64 characters; case is ignored. Used only while Hide tagged threads is on.')}>
        <input aria-label={t('Tags to hide')} className="grow" placeholder={t('wip, later')} disabled={!prefs.hideTaggedThreads} defaultValue={prefs.hiddenThreadTags} key={prefs.hiddenThreadTags} onBlur={(e) => { const v = e.currentTarget.value; if (v !== prefs.hiddenThreadTags) save(set('hiddenThreadTags', v)) }} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
