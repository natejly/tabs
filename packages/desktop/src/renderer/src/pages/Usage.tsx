import { BUDGET_FEATURES, PROVIDER_IDS } from '@boathouse/protocol'
import type { Budget, UsageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { isMock, mockUsage } from '../lib/mock'
import { budgetBar, budgetRows, FEATURE_LABELS, formatTokens, formatUsd, PROVIDER_LABELS, spendLabel, summarizeUsage } from '../lib/format'
import { Avatar, Banner, EmptyState, Field, Segmented, Skeleton, SkeletonList, Switch } from '../ui'
import { ErrorBanner } from './common'

const DAY_OPTIONS = [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]

function Bar({ spent, cap }: { spent: number; cap: number }) {
  const b = budgetBar(spent, cap)
  return (
    <div className="usage-bar">
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={b.pct} aria-label={b.label}>
        <div className={`progress-bar ${b.level}`} style={{ width: `${b.pct}%` }} />
      </div>
      <span className={`usage-bar-label tnum ${b.level === 'ok' ? 'muted' : ''}`}>{b.label}</span>
    </div>
  )
}

export function Usage() {
  const { agents, settings } = useApp()
  const [days, setDays] = useState('7')
  const [data, setData] = useState<UsageResponse | null>(null)
  const [error, setError] = useState<unknown>(null)

  const load = useCallback(async () => {
    setError(null)
    try { setData(isMock() ? mockUsage(agents.map((a) => a.id)) : await api.usage(Number(days))) } catch (e) { setError(e) }
  }, [days, agents])
  useEffect(() => { setData(null); void load() }, [load])

  const unavailable = error != null && !data
  const summary = useMemo(() => summarizeUsage(data?.rows ?? [], agents), [data, agents])
  const budget = data?.budget ?? settings.budget
  const total = data?.today.total ?? 0
  const perBot = data?.today.perBot ?? {}
  const rows = agents.filter((a) => a.kind === 'bot' || (perBot[a.id] ?? 0) > 0)
  const capped = budget.dailyUsdPerBot > 0 ? rows.filter((a) => (perBot[a.id] ?? 0) >= budget.dailyUsdPerBot) : []
  const totalCapped = budget.dailyUsdTotal > 0 && total >= budget.dailyUsdTotal
  const limitRows = data ? budgetRows(data.today, budget) : []
  const reached = limitRows.filter((r) => r.cap > 0 && r.spent >= r.cap).map((r) => r.name)
  const maxDay = Math.max(0.0001, ...summary.byDay.map((d) => d.usd))

  return (
    <section className="sec">
      <div className="page-head">
        <h2 className="sec-title">Usage</h2>
        <div className="page-actions">
          <Segmented label="Range" value={days} options={DAY_OPTIONS} onChange={setDays} />
          <button className="btn" onClick={() => { setData(null); void load() }}>Refresh</button>
        </div>
      </div>

      <ErrorBanner error={error} onRetry={load} />
      {(capped.length > 0 || totalCapped || reached.length > 0) && (
        <Banner kind="warn">
          {[
            totalCapped ? 'Daily total cap reached' : capped.length > 0 ? `Daily cap reached: ${capped.map((a) => a.name).join(', ')}` : '',
            reached.length > 0 ? `${budget.hardStop ? 'Limit reached' : 'Over the limit (alerts only)'}: ${reached.join(', ')}` : '',
          ].filter(Boolean).join('. ')}
        </Banner>
      )}

      {!unavailable && (<>
      <section className="section">
        <div className="section-head"><h2 className="section-title">Today</h2></div>
        {!data && !error ? <SkeletonList rows={3} /> : data && (
          <div className="card">
            <div className="stack gap-1">
              <div className="row"><span className="grow">All Bots</span><span className="hint">Daily total cap {budget.dailyUsdTotal > 0 ? formatUsd(budget.dailyUsdTotal) : 'off'}</span></div>
              <Bar spent={total} cap={budget.dailyUsdTotal} />
            </div>
            {rows.length === 0 ? (
              <EmptyState title="No Bots" />
            ) : (
              <div className="usage-rows">
                {rows.map((a) => (
                  <div key={a.id} className="usage-row">
                    <div className="row gap usage-who"><Avatar agent={a} size="sm" /><span className="truncate">{a.name}</span></div>
                    <Bar spent={perBot[a.id] ?? 0} cap={budget.dailyUsdPerBot} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head"><h2 className="section-title">Budget</h2></div>
        {!data && !error ? <SkeletonList rows={3} /> : data && (
          <div className="card">
            {limitRows.length === 0 ? (
              <EmptyState title="No provider or feature limits yet" />
            ) : (
              <div className="usage-rows">
                {limitRows.map((r) => (
                  <div key={`${r.kind}:${r.id}`} className="usage-row">
                    <div className="row gap usage-who"><span className="truncate">{r.name}</span><span className="hint">{r.kind === 'provider' ? 'Provider' : 'Feature'}</span></div>
                    <Bar spent={r.spent} cap={r.cap} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head"><h2 className="section-title">Last {days} days</h2>{data && <span className="hint tnum">{formatUsd(summary.totalUsd)} total</span>}</div>
        {!data && !error ? <Skeleton height={140} /> : data && (summary.byDay.length === 0 ? (
          <EmptyState title="No usage" />
        ) : (
          <>
            <div className="day-chart" role="img" aria-label={`Daily spend, ${summary.byDay.length} days`}>
              {summary.byDay.map((d) => {
                const lvl = budgetBar(d.usd, budget.dailyUsdTotal).level
                return (
                  <div key={d.day} className="day-col" title={`${d.day}: ${formatUsd(d.usd)}`}>
                    <span className="day-val tnum">{formatUsd(d.usd)}</span>
                    <div className="day-track"><div className={`day-fill ${lvl}`} style={{ height: `${Math.max(2, (d.usd / maxDay) * 100)}%` }} /></div>
                    <span className="day-label">{d.day.slice(5)}</span>
                  </div>
                )
              })}
            </div>
            <BreakdownTable title="Bot" rows={summary.byBot.map((b) => ({ ...b, key: b.agentId }))} />
            <BreakdownTable title="Source" rows={summary.bySource.map((s) => ({ key: s.source, name: s.source, ...s }))} />
            {data.rows.some((r) => r.priced === false) && <p className="hint">Some models have no known price: their tokens are counted, their cost shows as —, and daily caps only count models with a known price.</p>}
          </>
        ))}
      </section>
      </>)}

      <BudgetEditor />
    </section>
  )
}

function BreakdownTable({ title, rows }: { title: string; rows: { key: string; name: string; usd: number; inputTokens: number; outputTokens: number; cacheTokens: number; priced: number; unpriced: number }[] }) {
  return (
    <table className="table">
      <thead><tr><th>{title}</th><th className="num">Input</th><th className="num">Output</th><th className="num">Cache</th><th className="num">Spend</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.name}</td>
            <td className="num">{formatTokens(r.inputTokens)}</td>
            <td className="num">{formatTokens(r.outputTokens)}</td>
            <td className="num">{formatTokens(r.cacheTokens)}</td>
            <td className="num">{spendLabel(r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const cleaned = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, Number(v)]).filter(([, n]) => n !== 0))
const toStr = (r: Record<string, number | undefined> | undefined, ids: readonly string[]) => Object.fromEntries(ids.map((k) => [k, String(r?.[k] ?? 0)]))

function BudgetEditor() {
  const { settings, patchSettings } = useApp()
  const sb = settings.budget
  const [perBot, setPerBot] = useState(String(sb.dailyUsdPerBot))
  const [totalCap, setTotalCap] = useState(String(sb.dailyUsdTotal))
  const [prov, setProv] = useState(() => toStr(sb.perProvider, PROVIDER_IDS))
  const [feat, setFeat] = useState(() => toStr(sb.perFeature, BUDGET_FEATURES))
  const [hardStop, setHardStop] = useState(sb.hardStop)
  const [ntfy, setNtfy] = useState(sb.ntfy)
  const [phoneReady, setPhoneReady] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (!isMock()) api.notifyConfig().then((n) => setPhoneReady(n.configured)).catch(() => {}) }, [])

  const bad = (s: string) => s.trim() === '' || !Number.isFinite(Number(s)) || Number(s) < 0
  const invalid = [perBot, totalCap, ...Object.values(prov), ...Object.values(feat)].some(bad)
  const next: Budget = {
    dailyUsdPerBot: Number(perBot), dailyUsdTotal: Number(totalCap),
    perProvider: cleaned(prov), perFeature: cleaned(feat), hardStop, ntfy,
  }
  const dirty = JSON.stringify(next) !== JSON.stringify({ ...sb, perProvider: cleaned(toStr(sb.perProvider, PROVIDER_IDS)), perFeature: cleaned(toStr(sb.perFeature, BUDGET_FEATURES)) })

  const save = async () => {
    if (invalid) { setErr('Enter amounts of $0 or more'); return }
    setBusy(true); setErr(null)
    try { await patchSettings({ budget: next }); setSaved(true); setTimeout(() => setSaved(false), 1800) }
    catch (e) { setErr(errText(e)) }
    finally { setBusy(false) }
  }
  const num = (label: string, value: string, set: (v: string) => void) => (
    <Field key={label} label={label}>
      {(id) => <input id={id} type="number" min={0} step={0.5} inputMode="decimal" value={value} aria-invalid={bad(value)} onChange={(e) => { set(e.target.value); setErr(null) }} />}
    </Field>
  )

  return (
    <section className="section">
      <div className="section-head"><h2 className="section-title">Limits</h2></div>
      <div className="card">
        <div className="budget-grid">
          {num('Per Bot (USD)', perBot, setPerBot)}
          {num('All Bots (USD)', totalCap, setTotalCap)}
        </div>
        <span className="hint">Per provider, USD per day (0 = off)</span>
        <div className="budget-grid cols-4">
          {PROVIDER_IDS.filter((id) => id !== 'local').map((id) => num(PROVIDER_LABELS[id], prov[id], (v) => setProv((p) => ({ ...p, [id]: v }))))}
        </div>
        <span className="hint">Per feature, USD per day (0 = off)</span>
        <div className="budget-grid cols-4">
          {BUDGET_FEATURES.map((id) => num(FEATURE_LABELS[id], feat[id], (v) => setFeat((p) => ({ ...p, [id]: v }))))}
        </div>
        <div className="row gap">
          <div className="grow stack"><span>Stop calls at the limit</span><span className="hint desc">Off: limits only alert; calls keep going.</span></div>
          <Switch checked={hardStop} onChange={setHardStop} label="Stop calls at the limit" />
        </div>
        <div className="row gap">
          <div className="grow stack"><span>Push alerts to phone</span>{!phoneReady && <span className="hint">Set up Phone notifications in Apps first</span>}</div>
          <Switch checked={ntfy} onChange={setNtfy} label="Push alerts to phone" />
        </div>
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row gap">
          <span className="grow" />
          {saved && <span className="hint">Saved</span>}
          <button className="btn primary" onClick={save} disabled={busy || !dirty} aria-busy={busy}>Save limits</button>
        </div>
      </div>
    </section>
  )
}
