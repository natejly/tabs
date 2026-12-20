import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import type { SettingsBlock } from '../../pages/common'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { issuesApi, type IssuesConfig, type Tracker } from './api'
import { TRACKER_NAME } from './model'

const HINT: Record<Tracker, string> = { github: 'owner/repo', gitlab: 'group/project', forgejo: 'owner/repo', azure: 'organization/project', linear: 'Team key, like ENG', jira: 'Project key, like ABC' }

/** Linear and Jira accounts (a key or token, kept sealed on this computer) and the places issues are read from. Unverified against real accounts. */
function IssuesSettings() {
  const [c, setC] = useState<IssuesConfig | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [kind, setKind] = useState<'linear' | 'jira'>('linear')
  const [f, setF] = useState({ label: '', site: '', email: '', token: '' })
  const [tracker, setTracker] = useState<Tracker>('github')
  const [scope, setScope] = useState('')
  const [account, setAccount] = useState('')
  const load = useCallback(() => { issuesApi.config().then(setC).catch((e) => setErr(errText(e))) }, [])
  useEffect(load, [load])
  if (!c) return null
  const run = (p: Promise<unknown>, done?: () => void) => { setErr(null); p.then(() => { done?.(); load() }).catch((e) => setErr(errText(e))) }
  const needsAccount = tracker === 'linear' || tracker === 'jira'
  const accountsFor = c.accounts.filter((a) => a.kind === tracker)
  const ok = kind === 'jira' ? f.site.trim() && f.email.trim() && f.token.trim() : f.token.trim()
  return (
    <Sec title="Issue trackers" setting="issues.accounts">
      <p className="hint">Issues of your coding projects (GitHub, GitLab, Forgejo, Azure DevOps) use the command line tools already signed in on this computer. Linear and Jira use a key or token saved here, sealed on disk. Unverified against real accounts.</p>
      {err && <Banner kind="error">{err}</Banner>}
      {c.accounts.map((a) => (
        <SettingRow key={a.id} label={`${TRACKER_NAME[a.kind]}: ${a.label}`} desc={a.kind === 'jira' ? `${a.site} as ${a.email}` : 'API key saved'}>
          {() => <Button size="sm" variant="secondary" onClick={() => run(issuesApi.removeAccount(a.id))}>Remove</Button>}
        </SettingRow>
      ))}
      <SettingRow label="Add an account" desc="Linear: a personal API key. Jira Cloud: the site (yourteam.atlassian.net), your email and an API token." block>
        {() => (
          <div className="stack gap-2">
            <Select label="Tracker" value={kind} options={[{ value: 'linear', label: 'Linear' }, { value: 'jira', label: 'Jira Cloud' }]} onChange={(v) => setKind(v as 'linear' | 'jira')} />
            <input className="input" aria-label="Account name" placeholder="Name (optional)" maxLength={60} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
            {kind === 'jira' && <input className="input mono" aria-label="Jira site" placeholder="yourteam.atlassian.net" value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })} />}
            {kind === 'jira' && <input className="input" aria-label="Jira account email" placeholder="you@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
            <input className="input mono" type="password" autoComplete="off" aria-label={kind === 'jira' ? 'Jira API token' : 'Linear API key'} placeholder={kind === 'jira' ? 'API token' : 'API key'} value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} />
            <div><Button size="sm" disabled={!ok} onClick={() => run(issuesApi.addAccount({ kind, label: f.label, ...(kind === 'jira' ? { site: f.site.trim(), email: f.email.trim() } : {}), token: f.token.trim() }), () => setF({ label: '', site: '', email: '', token: '' }))}>Check and save</Button></div>
          </div>
        )}
      </SettingRow>
      <h3 className="code-group" data-setting="issues.places">Where issues are read from</h3>
      <p className="hint">Repositories of your coding projects are included on their own{c.detected.length ? ` (${c.detected.length} found)` : ''}. Add a repository, a Linear team or a Jira project here to include more.</p>
      {c.scopes.map((s) => (
        <SettingRow key={s.id} label={`${TRACKER_NAME[s.tracker]}: ${s.scope}`} desc={s.accountId ? c.accounts.find((a) => a.id === s.accountId)?.label : s.host}>
          {() => <Button size="sm" variant="secondary" onClick={() => run(issuesApi.removeScope(s.id))}>Remove</Button>}
        </SettingRow>
      ))}
      <SettingRow label="Add a place" desc="Where to read issues from." block>
        {() => (
          <div className="stack gap-2">
            <Select label="Tracker" value={tracker} options={Object.entries(TRACKER_NAME).map(([value, label]) => ({ value, label }))} onChange={(v) => { setTracker(v as Tracker); setAccount('') }} />
            {needsAccount && <Select label="Account" value={account} placeholder="Choose an account" options={accountsFor.map((a) => ({ value: a.id, label: a.label }))} onChange={setAccount} />}
            <input className="input mono" aria-label="Repository, team or project" placeholder={HINT[tracker]} value={scope} onChange={(e) => setScope(e.target.value)} />
            <div><Button size="sm" disabled={!scope.trim() || (needsAccount && !account)} onClick={() => run(issuesApi.addScope({ tracker, scope: scope.trim(), ...(needsAccount ? { accountId: account } : {}) }), () => setScope(''))}>Add</Button></div>
          </div>
        )}
      </SettingRow>
    </Sec>
  )
}

export const settingsPages: Record<string, SettingsBlock> = { issues: { page: 'connections', order: 52, Page: () => <IssuesSettings /> } }
