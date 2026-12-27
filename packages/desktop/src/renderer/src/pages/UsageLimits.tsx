import type { UsageLimitAccount, UsageLimitsResponse, UsageResetOutcome } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { PlanBars } from '../components/PlanBars'
import { paceText } from '../lib/planBars'
import { Button, EmptyState, SkeletonList, askConfirm } from '../ui'
import { notifyError, useApp } from '../context'
import { ErrorBanner } from './common'
import { t, localeTag } from '../../../shared/i18n'
import { clock, dayText } from '../lib/timeFormat'

const NAMES = { claude: 'Claude plan', codex: 'ChatGPT plan (Codex)', cursor: 'Cursor', grok: 'Grok', http: 'Quota source' } as const
const OUTCOME: Record<UsageResetOutcome, string> = { reset: 'Reset used. Limits refresh now.', nothingToReset: 'Nothing to reset: you are not limited.', noCredit: 'No reset credit is available.', alreadyRedeemed: 'That reset was already redeemed.' }

/** Banked resets with a confirmed "Use reset". Claude lists what each reset refills; Codex has one kind. */
function Credits({ a, onDone }: { a: UsageLimitAccount; onDone(msg: string): void }) {
  const c = a.resetCredits
  const [busy, setBusy] = useState(false)
  if (!c) return null
  const use = async (creditId: string | undefined, what: string) => {
    if (a.provider !== 'claude' && a.provider !== 'codex') return
    if (!(await askConfirm({ title: t('Use a reset?'), body: `This spends one banked reset (${what}) on ${a.account ?? NAMES[a.provider]}. It cannot be undone.`, confirmLabel: t('Use reset') }))) return
    setBusy(true)
    try { const r = await api.usageReset({ provider: a.provider, ...(creditId ? { creditId } : {}), ...(a.source ? { sourceId: a.source.id, accountId: a.source.accountId } : {}) }); onDone(`${OUTCOME[r.outcome]}${r.warning ? ` ${r.warning}` : ''}`) } catch (e) { notifyError(e) } finally { setBusy(false) }
  }
  const exp = (t?: number) => (t ? `, expires ${dayText(t)}` : '')
  return (
    <div className="stack gap-1" data-testid={`credits-${a.provider}`}>
      <span className="hint">{c.availableCount === 0 ? t('No banked resets.') : `${c.availableCount} banked reset${c.availableCount === 1 ? '' : 's'}${exp(c.nextExpiresAt)}.`}</span>
      {c.availableCount > 0 && (c.options?.length ? c.options : [{ creditId: c.nextCreditId, label: t('Reset'), description: '', availableCount: c.availableCount }]).map((o) => (
        <div key={o.creditId ?? 'next'} className="row gap"><span>{o.label}{o.availableCount > 1 ? ` (${o.availableCount})` : ''}</span>{o.description && <span className="muted truncate">{o.description}</span>}<span className="grow" /><Button type="button" size="sm" disabled={busy} onClick={() => void use(o.creditId, o.label)}>{t('Use reset')}</Button></div>
      ))}
    </div>
  )
}

/** Usage > Limits: every signed-in plan's quota windows in one list. The same account shows once; Cursor and Grok are read from their CLI's status text and marked unverified in Dev mode. */
export function UsageLimits({ again }: { /** Counts presses of the page's Refresh: a new one reads every plan again. */ again: number }) {
  const { devMode } = useApp()
  const [rep, setRep] = useState<UsageLimitsResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [note, setNote] = useState('')
  const load = useCallback(async (refresh = false) => {
    setError(null)
    try { setRep(await api.usageLimits(refresh)) } catch (e) { setError(e) }
  }, [])
  const seen = useRef(again)
  useEffect(() => { const pressed = again !== seen.current; if (pressed) setRep(null); void load(pressed) }, [load, again])
  return (
    <section className="sec u-card" aria-label={t('Plan limits')}>
      <h2 className="sec-title">{t('Plan limits')}</h2>
      <ErrorBanner error={error} onRetry={() => void load()} />
      {note && <p className="hint" role="status">{note}</p>}
      {rep?.notices?.map((n) => <p key={n} className="hint">{n}</p>)}
      {!rep && !error ? <SkeletonList rows={2} /> : rep && rep.accounts.length === 0 ? <EmptyState title={t('No plan limits to show')} desc={t('Sign in under Settings > Models or Coding agents to see limits here.')} /> : rep?.accounts.map((a) => (
        <div key={`${a.provider}:${a.account ?? ''}`} className="stack gap-1" data-testid={`limits-${a.provider}`}>
          <div className="row gap"><strong>{NAMES[a.provider]}</strong>{a.plan && <span className="badge">{a.plan}</span>}{a.account && <span className="muted truncate">{a.account}</span>}{a.source && <span className="badge" title={t('Reported by an outside source')}>{a.source.label}</span>}{a.profile && <span className="badge" title={t('Bound to this engine account')}>{a.profile.replace(/^[^:]+:/, '')}</span>}{a.unverified && devMode && <span className="badge warn" title={t('Not checked against the real service')}>{t('Unverified')}</span>}<span className="grow" /><span className="muted">{t('Checked {v0}', { v0: clock(a.checkedAt, { hour: 'numeric', minute: '2-digit' }) })}</span></div>
          <PlanBars detailed windows={a.windows} />
          {a.windows.map((w) => { const t = paceText(w); return t ? <span key={w.kind} className="hint">{w.label ?? w.kind}: {t}</span> : null })}
          {a.stale && <span className="hint">{t('Showing the last reading: {stale}', { stale: a.stale })}</span>}
          <Credits a={a} onDone={(m) => { setNote(m); setRep(null); void load(true) }} />
        </div>
      ))}
    </section>
  )
}
