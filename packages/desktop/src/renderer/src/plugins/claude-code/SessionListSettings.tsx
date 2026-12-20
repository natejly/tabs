import { useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select, Switch } from '../../ui'
import { useListPrefs, type ListPrefs } from './sessions/listPrefs'

/** Settings > Coding > Sessions list: how the list is laid out (by date or in project folders), how checkouts merge into one project, and thread groups. */
export function SessionListSettings() {
  const [prefs, set] = useListPrefs()
  const [err, setErr] = useState<string | null>(null)
  const save = (p: Promise<void>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <section className="stack gap-3" aria-label="Sessions list" data-testid="session-list-settings">
      <h3 className="code-group">Sessions list</h3>
      <SettingRow setting="coding.sessions-layout" label="Group sessions" desc="By date (default), or in collapsible project folders with six sessions each.">
        <Select label="Group sessions" value={prefs.sessionsLayout} options={[{ value: 'date', label: 'By date' }, { value: 'project', label: 'By project' }]} onChange={(v) => save(set('sessionsLayout', v as 'date' | 'project'))} />
      </SettingRow>
      <SettingRow setting="coding.project-grouping" label="Group checkouts" desc="Checkouts of one repository, on one computer or several, show as one project. A project can override this in its settings.">
        <Select label="Group checkouts" value={prefs.projectGrouping} options={[{ value: 'repository', label: 'By repository' }, { value: 'path', label: 'By repository path' }, { value: 'separate', label: 'Keep separate' }]} onChange={(v) => save(set('projectGrouping', v as typeof prefs.projectGrouping))} />
      </SettingRow>
      <SettingRow setting="coding.project-order" label="Project order" desc="The order of project folders when sessions are grouped by project: by last activity (default), by creation, or your own order (each folder's menu has Move up and Move down; kept on this computer).">
        <Select label="Project order" value={prefs.projectOrder} options={[{ value: 'updated', label: 'Last activity' }, { value: 'created', label: 'Created' }, { value: 'manual', label: 'Manual' }]} onChange={(v) => save(set('projectOrder', v as ListPrefs['projectOrder']))} />
      </SettingRow>
      <SettingRow setting="coding.working-section" label="Working section" desc="The live sessions get their own section at the top of the list, ones that need you first. Off keeps them in the list with the rest.">
        <Switch checked={prefs.workingSection} label="Working section" onChange={(v) => save(set('workingSection', v))} />
      </SettingRow>
      <SettingRow setting="coding.thread-groups" label="Thread groups (beta)" desc="Named, coloured groups that keep sessions with a shared goal together across projects and computers. Off by default.">
        <Switch checked={prefs.threadGroups} label="Thread groups" onChange={(v) => save(set('threadGroups', v))} />
      </SettingRow>
      <SettingRow setting="coding.hide-tagged-threads" label="Hide tagged threads" desc="Off by default. On: sessions and old Bot threads carrying one of the tags below leave every list and search, along with their helper sessions and side chats. Set tags from a thread's menu (Tags…).">
        <Switch checked={prefs.hideTaggedThreads} label="Hide tagged threads" onChange={(v) => save(set('hideTaggedThreads', v))} />
      </SettingRow>
      <SettingRow setting="coding.hidden-thread-tags" label="Tags to hide" desc="Comma separated, up to 16 tags of 64 characters; case is ignored. Used only while Hide tagged threads is on.">
        <input aria-label="Tags to hide" className="grow" placeholder="wip, later" disabled={!prefs.hideTaggedThreads} defaultValue={prefs.hiddenThreadTags} key={prefs.hiddenThreadTags} onBlur={(e) => { const v = e.currentTarget.value; if (v !== prefs.hiddenThreadTags) save(set('hiddenThreadTags', v)) }} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
