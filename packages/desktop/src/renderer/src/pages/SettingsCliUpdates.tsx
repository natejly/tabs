import type { ProviderUpdateRow } from '@boathouse/protocol'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { useProviderUpdates } from '../lib/updates'
import { Banner, Button, Switch } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { useState } from 'react'
import { t } from '../../../shared/i18n'

const LEVEL: Record<ProviderUpdateRow['advisory']['level'], string> = { ok: '', limited: 'Limited support', unsupported: 'Unsupported', incompatible: 'Incompatible' }

const copy = (t: string) => void navigator.clipboard.writeText(t).catch(() => {})

/** Settings > Models: the coding CLIs (Claude Code, Codex, Cursor, Grok): installed version against the latest, Set up and Update now through the install's own owner, version advisories, and the opt-in automatic update. */
export function CliUpdates() {
  const { settings, patchSettings } = useApp()
  const { state, reload, set, error } = useProviderUpdates()
  const [err, setErr] = useState<string | null>(null)
  const busy = !!state?.job && !state.job.done
  const act = (f: () => Promise<typeof state>) => { setErr(null); void f().then((s) => s && set(s)).catch((e) => setErr(errText(e))) }
  const outdated = (state?.rows ?? []).filter((r) => r.installed && r.outdated && !r.manual)
  const job = state?.job
  return (
    <Sec title={t('Coding CLIs')} setting="models.cli-updates" actions={<>
      <Button size="sm" disabled={busy} onClick={() => void reload(true)}>{t('Check now')}</Button>
      {outdated.length > 1 && <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => api.providerUpdateAll())}>{t('Update all')}</Button>}
    </>}>
      {(err || error) && <Banner kind="error" onDismiss={() => setErr(null)}>{err ?? error}</Banner>}
      {(state?.rows ?? []).map((r) => (
        <SettingRow key={r.id} label={r.name} desc={describe(r)}>
          {r.installed ? (
            <>
              {LEVEL[r.advisory.level] && <span className="set-value" title={r.advisory.message}>{LEVEL[r.advisory.level]}</span>}
              {r.outdated && (r.manual
                ? <Button size="sm" onClick={() => copy(r.updateCommand)}>{t('Copy update command')}</Button>
                : <Button size="sm" variant="primary" disabled={busy} loading={busy && job?.current === r.id} onClick={() => act(() => api.providerUpdateRun(r.id, 'update'))}>{t('Update now')}</Button>)}
            </>
          ) : (
            <>
              <Button size="sm" onClick={() => copy(r.installCommand)}>{t('Show command')}</Button>
              <Button size="sm" variant="primary" disabled={busy} loading={busy && job?.current === r.id} onClick={() => act(() => api.providerUpdateRun(r.id, 'install'))}>{t('Set up')}</Button>
            </>
          )}
        </SettingRow>
      ))}
      {job && (job.log.length > 0 || !job.done) && (
        <div className="set-row block"><pre className="set-log" aria-live="polite">{job.log.slice(-10).join('\n') || 'Starting…'}</pre>{busy && <Button size="sm" variant="ghost" onClick={() => act(() => api.providerUpdateCancel())}>{t('Cancel')}</Button>}</div>
      )}
      <SettingRow setting="models.cli-update-checks" label={t('Check for CLI updates')} desc={t('Asks the npm registry which version is newest, and refreshes the compatibility list from the Tabs repository. Off sends nothing.')}>
        <Switch checked={settings.providerUpdateChecks !== false} label={t('Check for CLI updates')} onChange={(v) => void patchSettings({ providerUpdateChecks: v }).then(() => reload(true)).catch(notifyError)} />
      </SettingRow>
      <SettingRow setting="models.cli-auto-update" label={t('Update coding CLIs automatically')} desc={t('Installs a new release a day after it ships, only while no Bot or coding session is working. A failure is retried a day later.')}>
        <Switch checked={settings.autoUpdateProviders === true} disabled={settings.providerUpdateChecks === false} label={t('Update coding CLIs automatically')} onChange={(v) => void patchSettings({ autoUpdateProviders: v }).catch(notifyError)} />
      </SettingRow>
    </Sec>
  )
}

function describe(r: ProviderUpdateRow): string {
  if (!r.installed) return `Not installed. Set up runs ${r.installCommand}.`
  const bits = [r.version ? `Installed ${r.version}.` : 'Installed.']
  if (r.outdated) bits.push(`${r.latest} is available${r.manual ? `. Tabs does not manage this install; run ${r.updateCommand}.` : ` through ${r.owner === 'self' ? 'its own updater' : r.owner}.`}`)
  else if (r.latest) bits.push('Up to date.')
  if (r.advisory.message) bits.push(r.advisory.message)
  if (r.updateRequired.length) bits.push(`Needs ${r.updateRequired.map((m) => m.minCli).sort().pop()} or newer for ${r.updateRequired.map((m) => m.match).join(', ')} models.`)
  return bits.join(' ')
}
