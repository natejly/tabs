import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import type { SettingsBlock } from '../../pages/common'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { issuesApi, type IssuesConfig, type Tracker } from './api'
import { TRACKER_NAME } from './model'
import { SecretSourceInput } from '../secrets/SecretSourceInput'
import { t } from '../../../../shared/i18n'

const HINT: Record<Tracker, string> = { github: 'owner/repo', gitlab: 'group/project', forgejo: 'owner/repo', azure: 'organization/project', linear: 'Team key, like ENG', jira: 'Project key, like ABC', gitcafe: 'owner/repo (read only)', tanstack: 'owner/repo' }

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
    <Sec title={t('Issue trackers')} setting="issues.accounts">
      <p className="hint">{t('Issues of your coding projects (GitHub, GitLab, Forgejo, Azure DevOps) use the command line tools already signed in on this computer. Linear and Jira use a key or token saved here, sealed on disk, or a 1Password reference. GitCafe and TanStack Source use the host token saved under Source control. Unverified against real accounts.')}</p>
      {err && <Banner kind="error">{err}</Banner>}
      {c.accounts.map((a) => (
        <SettingRow key={a.id} label={`${TRACKER_NAME[a.kind]}: ${a.label}`} desc={a.kind === 'jira' ? `${a.site} as ${a.email}` : t('API key saved')}>
          {() => <Button size="sm" variant="secondary" onClick={() => run(issuesApi.removeAccount(a.id))}>{t('Remove')}</Button>}
        </SettingRow>
      ))}
      <SettingRow label={t('Add an account')} desc={t('Linear: a personal API key. Jira Cloud: the site (yourteam.atlassian.net), your email and an API token.')} block>
        {() => (
          <div className="stack gap-2">
            <Select label={t('Tracker')} value={kind} options={[{ value: 'linear', label: t('Linear') }, { value: 'jira', label: t('Jira Cloud') }]} onChange={(v) => setKind(v as 'linear' | 'jira')} />
            <input className="input" aria-label={t('Account name')} placeholder={t('Name (optional)')} maxLength={60} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
            {kind === 'jira' && <input className="input mono" aria-label={t('Jira site')} placeholder={t('yourteam.atlassian.net')} value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })} />}
            {kind === 'jira' && <input className="input" aria-label={t('Jira account email')} placeholder={t('you@example.com')} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
            <SecretSourceInput label={kind === 'jira' ? t('Jira API token') : t('Linear API key')} value={f.token} onChange={(v) => setF({ ...f, token: v })} input={(p) => <input className="input mono grow" type="password" autoComplete="off" aria-label={kind === 'jira' ? t('Jira API token') : t('Linear API key')} placeholder={kind === 'jira' ? t('API token') : t('API key')} value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />
            <div><Button size="sm" disabled={!ok} onClick={() => run(issuesApi.addAccount({ kind, label: f.label, ...(kind === 'jira' ? { site: f.site.trim(), email: f.email.trim() } : {}), token: f.token.trim() }), () => setF({ label: '', site: '', email: '', token: '' }))}>{t('Check and save')}</Button></div>
          </div>
        )}
      </SettingRow>
      <h3 className="code-group" data-setting="issues.places">{t('Where issues are read from')}</h3>
      <p className="hint">{t('Repositories of your coding projects are included on their own{v0}. Add a repository, a Linear team or a Jira project here to include more.', { v0: c.detected.length ? ` (${c.detected.length} found)` : '' })}</p>
      {c.scopes.map((s) => (
        <SettingRow key={s.id} label={`${TRACKER_NAME[s.tracker]}: ${s.scope}`} desc={s.accountId ? c.accounts.find((a) => a.id === s.accountId)?.label : s.host}>
          {() => <Button size="sm" variant="secondary" onClick={() => run(issuesApi.removeScope(s.id))}>{t('Remove')}</Button>}
        </SettingRow>
      ))}
      <SettingRow label={t('Add a place')} desc={t('Where to read issues from.')} block>
        {() => (
          <div className="stack gap-2">
            <Select label={t('Tracker')} value={tracker} options={Object.entries(TRACKER_NAME).map(([value, label]) => ({ value, label }))} onChange={(v) => { setTracker(v as Tracker); setAccount('') }} />
            {needsAccount && <Select label={t('Account')} value={account} placeholder={t('Choose an account')} options={accountsFor.map((a) => ({ value: a.id, label: a.label }))} onChange={setAccount} />}
            <input className="input mono" aria-label={t('Repository, team or project')} placeholder={HINT[tracker]} value={scope} onChange={(e) => setScope(e.target.value)} />
            <div><Button size="sm" disabled={!scope.trim() || (needsAccount && !account)} onClick={() => run(issuesApi.addScope({ tracker, scope: scope.trim(), ...(needsAccount ? { accountId: account } : {}) }), () => setScope(''))}>{t('Add')}</Button></div>
          </div>
        )}
      </SettingRow>
    </Sec>
  )
}

export const settingsPages: Record<string, SettingsBlock> = { issues: { page: 'connections', order: 52, more: true, Page: () => <IssuesSettings /> } }
