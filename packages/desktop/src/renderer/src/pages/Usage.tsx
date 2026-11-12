import { BUDGET_FEATURES, PROVIDER_IDS } from '@boathouse/protocol'
import type { Budget, UsageGroup, UsageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { isMock, mockUsage } from '../lib/mock'
import { budgetBar, budgetRows, FEATURE_LABELS, formatTokens, formatUsd, PROVIDER_LABELS, spendLabel, summarizeUsage } from '../lib/format'
import { Avatar, Banner, EmptyState, Field, Segmented, Skeleton, SkeletonList, Switch } from '../ui'
import { SettingRow, rowShown } from './settingRow'
import { ErrorBanner, Sec } from './common'

const DAY_OPTIONS = [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]

const GROUPS: { value: UsageGroup; label: string }[] = [
  { value: 'day', label: 'Day' }, { value: 'model', label: 'Model' }, { value: 'payer', label: 'Paid with' },
  { value: 'bot', label: 'Bot' }, { value: 'feature', label: 'Feature' }, { value: 'chat', label: 'Chat' },
]
const PAYERS: Record<string, string> = { chatgpt_plan: 'ChatGPT plan', claude_plan: 'Claude plan', openai_key: 'OpenAI API key', anthropic_key: 'Anthropic API key', fireworks_key: 'Fireworks API key', claude_code: 'Claude Code', codex: 'Codex', cursor: 'Cursor', local: 'Local' }
const REASONS: Record<string, string> = { image: 'Image in message', not_on_plan: 'Model not on plan', plan_limit: 'Plan limit reached', plan_signed_out: 'Plan signed out', no_plan: 'No plan signed in' }

function Details({ data }: { data: UsageResponse }) {
  const { agents } = useApp()
  const [group, setGroup] = useState<UsageGroup>('payer')
  const rows = data.breakdown?.[group] ?? []
  const name = (key: string, reason?: string) => {
    if (group === 'payer') { const [p] = key.split(':'); return `${PAYERS[p] ?? p}${reason ? ` (${REASONS[reason] ?? reason})` : ''}` }
    if (group === 'bot') return key ? agents.find((a) => a.id === key)?.name ?? key.slice(0, 8) : 'No Bot'
    if (group === 'feature') return FEATURE_LABELS[key as keyof typeof FEATURE_LABELS] ?? key
    if (group === 'chat') return key ? key.slice(0, 8) : 'No chat'
    return key
  }
  return (
    <div className="stack">
      <Field label="Group by">
        {(id) => <select id={id} value={group} onChange={(e) => setGroup(e.target.value as UsageGroup)}>{GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</select>}
      </Field>
      {rows.length === 0 ? <EmptyState title="No calls recorded in this range" /> : (
        <table className="table">
          <thead><tr><th>{GROUPS.find((g) => g.value === group)!.label}</th><th className="num">Calls</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{name(r.key, r.reason)}</td>
                <td className="num">{r.calls}</td>
                <td className="num">{formatTokens(r.inputTokens)}</td>
                <td className="num">{formatTokens(r.outputTokens)}</td>
                <td className="num">{r.priced || r.usd > 0 ? formatUsd(r.usd) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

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
  const { agents, settings, devMode } = useApp()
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
    <>
      <div className="page-head">
        <h2 className="sec-title">Usage</h2>
        <div className="page-actions">
          <Segmented setting="usage.range" label="Range" value={days} options={DAY_OPTIONS} onChange={setDays} />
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
      <Sec title="Today" setting="usage.today">
        {!data && !error ? <SkeletonList rows={3} /> : data && (
          <div className="stack gap-1">
            <div className="stack gap-1">
              <div className="row"><span className="grow">All Bots</span><span className="hint">Daily total cap {budget.dailyUsdTotal > 0 ? formatUsd(budget.dailyUsdTotal) : 'off'}</span></div>
              <Bar spent={total} cap={budget.dailyUsdTotal} />
            </div>
            {rows.length === 0 ? (
              <EmptyState title="No Bots yet" />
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
      </Sec>

      <section className="sec" data-setting="usage.chart">
        <h2 className="sec-title">Last {days} days{data && <span className="hint tnum"> · {formatUsd(summary.totalUsd)} total</span>}</h2>
        {!data && !error ? <Skeleton height={140} /> : data && (summary.byDay.length === 0 ? (
          <EmptyState title="No usage yet" />
        ) : (
          <div className="stack">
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
            <BreakdownTable setting="usage.by-bot" title="Bot" rows={summary.byBot.map((b) => ({ ...b, key: b.agentId }))} />
            {rowShown('usage.by-source', devMode) && <BreakdownTable setting="usage.by-source" title="Source" rows={summary.bySource.map((s) => ({ key: s.source, name: s.source, ...s }))} />}
            {data.rows.some((r) => r.priced === false) && <p className="hint desc">Some models have no known price: their tokens are counted, their cost shows as —, and daily caps only count models with a known price.</p>}
          </div>
        ))}
      </section>
      </>)}

      {data?.breakdown && <Sec title="Details" setting="usage.details"><Details data={data} /></Sec>}

      <BudgetEditor spend={limitRows} />
    </>
  )
}

function BreakdownTable({ setting, title, rows }: { setting: string; title: string; rows: { key: string; name: string; usd: number; inputTokens: number; outputTokens: number; cacheTokens: number; priced: number; unpriced: number }[] }) {
  return (
    <table className="table" data-setting={setting}>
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

function BudgetEditor({ spend }: { spend: ReturnType<typeof budgetRows> }) {
  const { settings, patchSettings, devMode } = useApp()
  const sb = settings.budget
  const [perBot, setPerBot] = useState(String(sb.dailyUsdPerBot))
  const [totalCap, setTotalCap] = useState(String(sb.dailyUsdTotal))
  const [prov, setProv] = useState(() => toStr(sb.perProvider, PROVIDER_IDS))
  const [feat, setFeat] = useState(() => toStr(sb.perFeature, BUDGET_FEATURES))
  const hardStop = sb.hardStop
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const bad = (s: string) => s.trim() === '' || !Number.isFinite(Number(s)) || Number(s) < 0
  const invalid = [perBot, totalCap, ...Object.values(prov), ...Object.values(feat)].some(bad)
  const next: Budget = {
    dailyUsdPerBot: Number(perBot), dailyUsdTotal: Number(totalCap),
    perProvider: cleaned(prov), perFeature: cleaned(feat), hardStop, ntfy: sb.ntfy,
  }
  const dirty = JSON.stringify(next) !== JSON.stringify({ ...sb, perProvider: cleaned(toStr(sb.perProvider, PROVIDER_IDS)), perFeature: cleaned(toStr(sb.perFeature, BUDGET_FEATURES)) })

  const save = async () => {
    if (invalid) { setErr('Enter amounts of $0 or more'); return }
    setBusy(true); setErr(null)
    try { await patchSettings({ budget: next }); setSaved(true); setTimeout(() => setSaved(false), 1800) }
    catch (e) { setErr(errText(e)) }
    finally { setBusy(false) }
  }
  const setHardStop = async (v: boolean) => {
    setErr(null)
    try { await patchSettings({ budget: { ...sb, hardStop: v } }) } catch (e) { setErr(errText(e)) }
  }
  const row = (kind: string, id: string) => spend.find((r) => r.kind === kind && r.id === id)
  const num = (label: string, value: string, set: (v: string) => void, r?: ReturnType<typeof row>, setting?: string) => (
    <div key={label} className="stack gap-1">
      <Field setting={setting} label={label}>
        {(id) => <span className="row gap-1"><span aria-hidden="true">$</span><input id={id} type="number" min={0} step={0.5} inputMode="decimal" value={value} aria-invalid={bad(value)} onChange={(e) => { set(e.target.value); setErr(null) }} /></span>}
      </Field>
      {r && <Bar spent={r.spent} cap={r.cap} />}
    </div>
  )

  return (
    <Sec title="Daily limits">
      <div className="stack">
        <div className="budget-grid">
          {num('Each Bot, per day', perBot, setPerBot, undefined, 'usage.cap-per-bot')}
          {num('All Bots, per day', totalCap, setTotalCap, undefined, 'usage.cap-total')}
        </div>
        {rowShown('usage.cap-provider', devMode) && <>
          <span className="hint">Per provider, USD per day (0 = off)</span>
          <div className="budget-grid cols-4" data-setting="usage.cap-provider">
            {PROVIDER_IDS.filter((id) => id !== 'local' && id !== 'claude-cli').map((id) => num(PROVIDER_LABELS[id], prov[id], (v) => setProv((p) => ({ ...p, [id]: v })), row('provider', id)))}
          </div>
          <span className="hint">Per feature, USD per day (0 = off)</span>
          <div className="budget-grid cols-4" data-setting="usage.cap-feature">
            {BUDGET_FEATURES.map((id) => num(FEATURE_LABELS[id], feat[id], (v) => setFeat((p) => ({ ...p, [id]: v })), row('feature', id)))}
          </div>
          {spend.filter((r) => r.kind === 'provider' && r.id === 'local').map((r) => (
            <div key={r.id} className="usage-row"><div className="row gap usage-who"><span className="truncate">{r.name}</span><span className="hint">Provider</span></div><Bar spent={r.spent} cap={r.cap} /></div>
          ))}
        </>}
        <SettingRow setting="usage.hard-stop" label="Stop at the limit" desc="Bots stop replying for the day once a limit is reached.">
          <Switch checked={hardStop} onChange={setHardStop} label="Stop at the limit" />
        </SettingRow>
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row gap">
          <span className="grow" />
          {saved && <span className="hint">Saved</span>}
          <button className="btn primary" onClick={save} disabled={busy || !dirty} aria-busy={busy}>Save limits</button>
        </div>
      </div>
    </Sec>
  )
}
