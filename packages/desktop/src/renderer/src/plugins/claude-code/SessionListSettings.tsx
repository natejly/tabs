import { useState } from 'react'
import { errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select, Switch } from '../../ui'
import { useListPrefs } from './sessions/listPrefs'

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
      <SettingRow setting="coding.thread-groups" label="Thread groups (beta)" desc="Named, coloured groups that keep sessions with a shared goal together across projects and computers. Off by default.">
        <Switch checked={prefs.threadGroups} label="Thread groups" onChange={(v) => save(set('threadGroups', v))} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
