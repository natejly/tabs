import type { CodeConfig, CodeForge, CodeForgesInfo } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { req } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { Button, Select, Switch, Tip } from '../../ui'
import { usePoll } from '../coding/hooks'
import { SourceTokens } from './SourceTokens'
import { t } from '../../../../shared/i18n'

/** The provider list for Settings (one read; Rescan reads it again). */
export const useForges = () => usePoll(() => req<CodeForgesInfo>('GET', '/api/claude-code/forges'), null)

const ACTIVE = '' // "gh's active login"

/** The server's sentence about a host, as a state of a few words; the sentence itself is the tooltip. One it does not know stays as it is. */
export const hostState = (problem: string | undefined): string =>
  !problem ? t('Ready') : /is not installed/.test(problem) ? t('Not installed') : /not signed in|has no login/.test(problem) ? t('Not signed in') : /needs a token|has no token/.test(problem) ? t('Needs a token') : problem
const installPage = (problem = ''): string | undefined => /is not installed\. Install it from (https:\/\/\S+)/.exec(problem)?.[1]

/** Source control providers: which CLI each needs and whether it is ready here, a switch to stop offering one, and for GitHub which login acts for each owner. */
export function ForgeStatus({ info, err, reload, config, onChange }: { info: CodeForgesInfo | null; err: string | null; reload: () => Promise<void>; config: Pick<CodeConfig, 'forgesOff' | 'ghOwners'>; onChange: (p: Partial<Pick<CodeConfig, 'forgesOff' | 'ghOwners'>>) => void }) {
  const off = new Set<CodeForge>(config.forgesOff ?? [])
  const accounts = info?.forges.find((f) => f.kind === 'github')?.accounts ?? []
  return (
    <section className="stack gap-3" data-testid="forge-status">
      <SourceTokens reload={reload}>
      <div className="row"><h3 className="code-group">{t('Source control')}</h3><span className="spacer" /><Button type="button" size="sm" onClick={() => void reload()}>{t('Rescan')}</Button></div>
      <p className="hint">{t('Each host uses its own command line tool, or a saved host token.')}</p>
      {err && <p className="hint">{err}</p>}
      {!info && !err && <p className="hint">{t('Checking…')}</p>}
      {info?.forges.map((f) => (
        <div key={f.kind} className="row gap" data-testid={`forge-${f.kind}`}>
          <strong>{f.label}</strong><code>{f.cli}</code>
          <span className="hint">{[f.watch ? 'watch' : '', f.ci ? 'CI' : '', f.review ? 'threads' : ''].filter(Boolean).join(' · ')}</span><span className="spacer" />
          {installPage(f.problem) && <ExtLink href={installPage(f.problem)!} label={t('Install {name}', { name: f.cli })}>{t('Install')}</ExtLink>}
          {f.problem ? <Tip label={f.problem}><span className="hint" tabIndex={0}>{hostState(f.problem)}</span></Tip> : <span className="hint">{hostState(undefined)}</span>}
          <Switch label={`Offer ${f.label}`} checked={!off.has(f.kind)} onChange={(on) => { const next = new Set(off); if (on) next.delete(f.kind); else next.add(f.kind); onChange({ forgesOff: [...next] }) }} />
        </div>
      ))}
      </SourceTokens>
      {accounts.length > 0 && info && info.owners.map((o) => (
        <div key={o} className="row gap" data-testid={`gh-owner-${o}`}>
          <span>{rich('GitHub account for <c>{o}</c>', { c: (x) => <code>{x}</code> }, { o })}</span><span className="spacer" />
          <Select label={`GitHub account for ${o}`} value={config.ghOwners?.[o] ?? ACTIVE} options={[{ value: ACTIVE, label: t('The active gh login') }, ...accounts.map((a) => ({ value: a, label: a }))]} onChange={(v) => { const { [o]: _gone, ...rest } = config.ghOwners ?? {}; onChange({ ghOwners: v ? { ...rest, [o]: v } : rest }) }} />
        </div>
      ))}
    </section>
  )
}
