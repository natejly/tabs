import type { CodeForgeStatus } from '@boathouse/protocol'
import { req } from '../../api'
import { Button } from '../../ui'
import { usePoll } from '../coding/hooks'

/** Source control providers: which CLI each one needs and whether it is installed and signed in here. Rescan asks each CLI again (T3 "Source control" settings). */
export function ForgeStatus() {
  const { data, err, reload } = usePoll(() => req<CodeForgeStatus[]>('GET', '/api/claude-code/forges'), null)
  return (
    <section className="stack gap-3" data-testid="forge-status">
      <div className="row"><h3 className="code-group">Source control</h3><span className="spacer" /><Button type="button" size="sm" onClick={() => void reload()}>Rescan</Button></div>
      <p className="hint">Opening and reading pull requests goes through each provider's own command line tool; Tabs never stores a token. Watching a pull request works for GitHub only for now, and the other providers are untested against a real account.</p>
      {err && <p className="hint">{err}</p>}
      {!data && !err && <p className="hint">Checking…</p>}
      {data?.map((f) => (
        <div key={f.kind} className="row gap" data-testid={`forge-${f.kind}`}>
          <strong>{f.label}</strong><code>{f.cli}</code><span className="spacer" />
          <span className="hint">{f.problem ?? 'Ready'}</span>
        </div>
      ))}
    </section>
  )
}
