import type { UsageLimitsResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { PlanBars } from '../components/PlanBars'
import { paceText } from '../lib/planBars'
import { Button, EmptyState, SkeletonList } from '../ui'
import { ErrorBanner } from './common'

const NAMES = { claude: 'Claude plan', codex: 'ChatGPT plan (Codex)', cursor: 'Cursor', grok: 'Grok' } as const

/** Usage > Limits: every signed-in plan's quota windows in one list. The same account shows once; Cursor and Grok are read from their CLI's status text and marked unverified. */
export function UsageLimits() {
  const [rep, setRep] = useState<UsageLimitsResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const load = useCallback(async (refresh = false) => {
    setError(null)
    try { setRep(await api.usageLimits(refresh)) } catch (e) { setError(e) }
  }, [])
  useEffect(() => { void load() }, [load])
  return (
    <section className="sec u-card" aria-label="Limits">
      <h2 className="sec-title">Limits <Button type="button" size="sm" variant="ghost" onClick={() => { setRep(null); void load(true) }}>Refresh</Button></h2>
      <ErrorBanner error={error} onRetry={() => void load()} />
      {!rep && !error ? <SkeletonList rows={2} /> : rep && rep.accounts.length === 0 ? <EmptyState title="No plan limits to show" desc="Sign in to Claude, Codex, Cursor or Grok in Settings > Models and their usage windows appear here." /> : rep?.accounts.map((a) => (
        <div key={`${a.provider}:${a.account ?? ''}`} className="stack gap-1" data-testid={`limits-${a.provider}`}>
          <div className="row gap"><strong>{NAMES[a.provider]}</strong>{a.plan && <span className="badge">{a.plan}</span>}{a.account && <span className="muted truncate">{a.account}</span>}{a.unverified && <span className="badge warn" title="Read from the CLI's status text; not checked against the real CLI">Unverified</span>}<span className="grow" /><span className="muted">Checked {new Date(a.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div>
          <PlanBars detailed windows={a.windows} />
          {a.windows.map((w) => { const t = paceText(w); return t ? <span key={w.kind} className="hint">{w.label ?? w.kind}: {t}</span> : null })}
        </div>
      ))}
    </section>
  )
}
