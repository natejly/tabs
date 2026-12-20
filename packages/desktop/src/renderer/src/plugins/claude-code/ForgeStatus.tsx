import type { CodeConfig, CodeForge, CodeForgesInfo } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { req } from '../../api'
import { Button, Select, Switch } from '../../ui'
import { usePoll } from '../coding/hooks'
import { t } from '../../../../shared/i18n'

/** The provider list for Settings (one read; Rescan reads it again). */
export const useForges = () => usePoll(() => req<CodeForgesInfo>('GET', '/api/claude-code/forges'), null)

const ACTIVE = '' // "gh's active login"

/**
 * Source control providers (T3 "Source control" settings): which CLI each one needs and whether it is installed and signed in here, a switch to stop offering one, and for GitHub which signed-in login acts for each repository owner.
 * The switches and choices edit the Repos form's draft; its Save writes them.
 */
export function ForgeStatus({ info, err, reload, config, onChange }: { info: CodeForgesInfo | null; err: string | null; reload: () => Promise<void>; config: Pick<CodeConfig, 'forgesOff' | 'ghOwners'>; onChange: (p: Partial<Pick<CodeConfig, 'forgesOff' | 'ghOwners'>>) => void }) {
  const off = new Set<CodeForge>(config.forgesOff ?? [])
  const accounts = info?.forges.find((f) => f.kind === 'github')?.accounts ?? []
  return (
    <section className="stack gap-3" data-testid="forge-status">
      <div className="row"><h3 className="code-group">{t('Source control')}</h3><span className="spacer" /><Button type="button" size="sm" onClick={() => void reload()}>{t('Rescan')}</Button></div>
      <p className="hint">{t('Opening and reading pull requests goes through each provider\'s own command line tool; Tabs never stores a token. GitLab, Azure DevOps and Forgejo are built against fake command line tools and are unverified against a real account. Bitbucket has no command line tool, so it ends on the pushed branch.')}</p>
      {err && <p className="hint">{err}</p>}
      {!info && !err && <p className="hint">{t('Checking…')}</p>}
      {info?.forges.map((f) => (
        <div key={f.kind} className="row gap" data-testid={`forge-${f.kind}`}>
          <strong>{f.label}</strong><code>{f.cli}</code>
          <span className="hint">{[f.watch ? 'watch' : '', f.ci ? 'CI' : '', f.review ? 'threads' : '', f.kind !== 'github' && f.kind !== 'bitbucket' ? 'unverified' : ''].filter(Boolean).join(' · ')}</span><span className="spacer" />
          <span className="hint">{f.problem ?? t('Ready')}</span>
          <Switch label={`Offer ${f.label}`} checked={!off.has(f.kind)} onChange={(on) => { const next = new Set(off); if (on) next.delete(f.kind); else next.add(f.kind); onChange({ forgesOff: [...next] }) }} />
        </div>
      ))}
      {accounts.length > 0 && info && info.owners.map((o) => (
        <div key={o} className="row gap" data-testid={`gh-owner-${o}`}>
          <span>{rich('GitHub account for <c>{o}</c>', { c: (x) => <code>{x}</code> }, { o })}</span><span className="spacer" />
          <Select label={`GitHub account for ${o}`} value={config.ghOwners?.[o] ?? ACTIVE} options={[{ value: ACTIVE, label: t('The active gh login') }, ...accounts.map((a) => ({ value: a, label: a }))]} onChange={(v) => { const { [o]: _gone, ...rest } = config.ghOwners ?? {}; onChange({ ghOwners: v ? { ...rest, [o]: v } : rest }) }} />
        </div>
      ))}
    </section>
  )
}
