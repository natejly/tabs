import type { UsageResponse } from '@grokbot/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { budgetBar, formatTokens, formatUsd, summarizeUsage } from '../lib/format'
import { Avatar, Banner, EmptyState, Field, Segmented, Skeleton, SkeletonList } from '../ui'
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
    try { setData(await api.usage(Number(days))) } catch (e) { setError(e) }
  }, [days])
  useEffect(() => { setData(null); void load() }, [load])

  const summary = useMemo(() => summarizeUsage(data?.rows ?? [], agents), [data, agents])
  const budget = data?.budget ?? settings.budget
  const total = data?.today.total ?? 0
  const perBot = data?.today.perBot ?? {}
  const rows = agents.filter((a) => a.kind === 'bot' || (perBot[a.id] ?? 0) > 0)
  const capped = budget.dailyUsdPerBot > 0 ? rows.filter((a) => (perBot[a.id] ?? 0) >= budget.dailyUsdPerBot) : []
  const totalCapped = budget.dailyUsdTotal > 0 && total >= budget.dailyUsdTotal
  const maxDay = Math.max(0.0001, ...summary.byDay.map((d) => d.usd))

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Usage</h1>
          <p className="page-desc">What your Bots have spent, and the daily caps that keep it in check.</p>
        </div>
        <div className="page-actions">
          <Segmented label="Range" value={days} options={DAY_OPTIONS} onChange={setDays} />
          <button className="btn" onClick={() => { setData(null); void load() }}>Refresh</button>
        </div>
      </div>

      <ErrorBanner error={error} onRetry={load} />
      {(capped.length > 0 || totalCapped) && (
        <Banner kind="warn">
          {totalCapped ? 'The daily total cap has been reached' : `${capped.map((a) => a.name).join(', ')} ${capped.length > 1 ? 'have' : 'has'} hit the daily cap`}
          {' — '}routines and heartbeat are paused until you raise the cap or tomorrow.
        </Banner>
      )}

      <section className="section">
        <div className="section-head"><h2 className="section-title">Today</h2></div>
        {!data && !error ? <SkeletonList rows={3} /> : data && (
          <div className="card">
            <div className="stack gap-1">
              <div className="row"><span className="grow">All Bots</span><span className="hint">Daily total cap {budget.dailyUsdTotal > 0 ? formatUsd(budget.dailyUsdTotal) : 'off'}</span></div>
              <Bar spent={total} cap={budget.dailyUsdTotal} />
            </div>
            {rows.length === 0 ? (
              <EmptyState icon="💸" title="No Bots yet" description="Create a Bot and its spend will show up here." />
            ) : (
              <div className="usage-rows">
                {rows.map((a) => (
                  <div key={a.id} className="usage-row">
                    <div className="row gap usage-who"><Avatar agent={a} size="sm" ring={false} /><span className="truncate">{a.name}</span></div>
                    <Bar spent={perBot[a.id] ?? 0} cap={budget.dailyUsdPerBot} />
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
          <EmptyState icon="📊" title="No usage recorded" description="Spend appears here after your Bots make model calls." />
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
          </>
        ))}
      </section>

      <BudgetEditor />
    </div>
  )
}

function BreakdownTable({ title, rows }: { title: string; rows: { key: string; name: string; usd: number; inputTokens: number; outputTokens: number; cacheTokens: number }[] }) {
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
            <td className="num">{formatUsd(r.usd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function BudgetEditor() {
  const { settings, patchSettings } = useApp()
  const [perBot, setPerBot] = useState(String(settings.budget.dailyUsdPerBot))
  const [totalCap, setTotalCap] = useState(String(settings.budget.dailyUsdTotal))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const a = Number(perBot)
  const b = Number(totalCap)
  const invalid = (s: string, n: number) => s.trim() === '' || !Number.isFinite(n) || n < 0
  const dirty = a !== settings.budget.dailyUsdPerBot || b !== settings.budget.dailyUsdTotal

  const save = async () => {
    if (invalid(perBot, a) || invalid(totalCap, b)) { setErr('Enter amounts of $0 or more. Use 0 for no cap.'); return }
    setBusy(true); setErr(null)
    try { await patchSettings({ budget: { dailyUsdPerBot: a, dailyUsdTotal: b } }); setSaved(true); setTimeout(() => setSaved(false), 1800) }
    catch (e) { setErr(errText(e)) }
    finally { setBusy(false) }
  }

  return (
    <section className="section">
      <div className="section-head"><h2 className="section-title">Daily caps</h2></div>
      <div className="card">
        <div className="budget-grid">
          <Field label="Per Bot (USD)" hint="Each Bot stops making model calls past this.">
            {(id) => <input id={id} type="number" min={0} step={0.5} inputMode="decimal" value={perBot} aria-invalid={invalid(perBot, a)} onChange={(e) => { setPerBot(e.target.value); setErr(null) }} />}
          </Field>
          <Field label="All Bots (USD)" hint="Combined daily limit across every Bot.">
            {(id) => <input id={id} type="number" min={0} step={0.5} inputMode="decimal" value={totalCap} aria-invalid={invalid(totalCap, b)} onChange={(e) => { setTotalCap(e.target.value); setErr(null) }} />}
          </Field>
        </div>
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row gap">
          <span className="hint grow">The day resets at midnight {settings.timezone}. 0 means no cap.</span>
          {saved && <span className="hint">Saved</span>}
          <button className="btn primary" onClick={save} disabled={busy || !dirty} aria-busy={busy}>Save caps</button>
        </div>
      </div>
    </section>
  )
}
