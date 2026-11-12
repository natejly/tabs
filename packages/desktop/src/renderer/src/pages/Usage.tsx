import { BUDGET_FEATURES, PROVIDER_IDS } from '@boathouse/protocol'
import type { Agent, Budget, UsageGroup, UsageRange, UsageRangeResponse, UsageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { isMock, mockUsage, mockUsageRange } from '../lib/mock'
import { RANGE_DAYS, RANGE_HEAD, RANGE_OPTIONS, FEATURE_NAMES, bucketLabel, chartSummary, deltaText, niceTop, routeName, share } from '../lib/usageView'
import { ProviderLogo } from '../components/ProviderLogo'
import { modelName, useProviders } from '../components/ModelSelect'
import { budgetBar, budgetRows, FEATURE_LABELS, formatTokens, formatUsd, PROVIDER_LABELS } from '../lib/format'
import { Avatar, Banner, EmptyState, Field, Segmented, Skeleton, SkeletonList, Switch } from '../ui'
import { SettingRow, rowShown } from './settingRow'
import { ErrorBanner, Sec } from './common'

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

/** Bot id -> chart colour: the Bot's own colour, else a fallback; unknown ids (deleted Bots, '' = no Bot) are grey. */
const FALLBACK = ['#8E8CF8', '#5DB4F6', '#5ED3A6', '#FF8A6B', '#F4C64E', '#F38DC2']
const OTHER = '#8c8ca0'

export function Usage() {
  const { agents, settings } = useApp()
  const { list } = useProviders()
  const [range, setRange] = useState<UsageRange>('7d')
  const [rep, setRep] = useState<UsageRangeResponse | null>(null)
  const [data, setData] = useState<UsageResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const ids = agents.map((a) => a.id)

  const load = useCallback(async () => {
    setError(null)
    try {
      if (isMock()) { setRep(mockUsageRange(ids, range)); setData(mockUsage(ids)); return }
      const [r, d] = await Promise.all([api.usageRange(range), api.usage(RANGE_DAYS[range])])
      setRep(r); setData(d)
    } catch (e) { setError(e) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, ids.join(',')])
  useEffect(() => { setRep(null); void load() }, [load])

  const name = (id: string) => (id ? agents.find((a) => a.id === id)?.name ?? 'Removed Bot' : 'No Bot')
  const colorOf = (id: string) => { const i = agents.findIndex((a) => a.id === id); return i < 0 ? OTHER : agents[i]!.color || FALLBACK[i % FALLBACK.length]! }
  const budget = data?.budget ?? settings.budget
  const total = data?.today.total ?? 0
  const perBot = data?.today.perBot ?? {}
  const limitRows = data ? budgetRows(data.today, budget) : []
  const reached = limitRows.filter((r) => r.cap > 0 && r.spent >= r.cap).map((r) => r.name)
  const capped = budget.dailyUsdPerBot > 0 ? agents.filter((a) => (perBot[a.id] ?? 0) >= budget.dailyUsdPerBot) : []
  const totalCapped = budget.dailyUsdTotal > 0 && total >= budget.dailyUsdTotal
  const unavailable = error != null && !rep

  return (
    <>
      <div className="page-head">
        <h2 className="sec-title">Usage</h2>
        <div className="page-actions">
          <Segmented setting="usage.range" label="Period" value={range} options={RANGE_OPTIONS} onChange={setRange} />
          <button className="btn" onClick={() => { setRep(null); void load() }}>Refresh</button>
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

      {!unavailable && (!rep ? <SkeletonList rows={4} /> : (
        <>
          <Headline rep={rep} agents={agents} colorOf={colorOf} name={name} />
          <div className="u-cols">
            <section className="sec u-card" aria-label="By Bot" data-setting="usage.by-bot">
              <h2 className="sec-title">By Bot</h2>
              {rep.bots.length === 0 ? <EmptyState title="No usage in this period" /> : rep.bots.map((b) => {
                const a = agents.find((x) => x.id === b.id)
                return (
                  <div key={b.id} className="u-row">
                    {a ? <Avatar agent={a} size={20} /> : <span className="u-dot" style={{ background: OTHER }} aria-hidden="true" />}
                    <span className="u-name truncate">{name(b.id)}</span>
                    <span className="u-num tnum">{formatUsd(b.usd)}</span>
                    <span className="u-track" aria-hidden="true"><span style={{ width: `${(b.usd / (rep.bots[0]!.usd || 1)) * 100}%`, background: colorOf(b.id) }} /></span>
                    <span className="u-share muted">{share(b.usd, rep.total)}</span>
                    <span className="u-aside muted truncate">{b.topModel && list ? modelName(list)(b.topModel) : b.topModel?.slice(b.topModel.indexOf(':') + 1)}</span>
                  </div>
                )
              })}
            </section>
            <section className="sec u-card" aria-label="By model" data-setting="usage.by-model">
              <h2 className="sec-title">By model <span className="u-legend muted"><i className="u-key main" />Main <i className="u-key bg" />Background</span></h2>
              {rep.models.length === 0 ? <EmptyState title="No usage in this period" /> : rep.models.map((m) => {
                const max = rep.models[0]!.usd || 1
                const plan = m.usd === 0 && m.calls > 0
                return (
                  <div key={m.model} className="u-row model">
                    <ProviderLogo model={m.model} size={16} fallback={<span className="u-dot" aria-hidden="true" />} />
                    <span className="grow u-model">
                      <span className="u-name truncate">{list ? modelName(list)(m.model) : m.model.slice(m.model.indexOf(':') + 1)}</span>
                      <span className="muted">{plan ? `${m.calls} calls · not priced` : `Main ${formatUsd(m.mainUsd)} · Background ${formatUsd(m.backgroundUsd)}`}</span>
                    </span>
                    <span className="u-track short" aria-hidden="true"><span className="main" style={{ width: `${(m.mainUsd / max) * 100}%` }} /><span className="bg" style={{ width: `${(m.backgroundUsd / max) * 100}%` }} /></span>
                    <span className="u-num tnum">{plan ? 'Included' : formatUsd(m.usd)}</span>
                  </div>
                )
              })}
            </section>
          </div>
          <div className="u-cols">
            <section className="sec u-card" aria-label="Where it goes" data-setting="usage.by-source">
              <h2 className="sec-title">Where it goes</h2>
              {rep.features.map((f) => (
                <div key={f.key} className="u-row feat">
                  <span className="u-name">{FEATURE_NAMES[f.key]}</span>
                  <span className="u-track" aria-hidden="true"><span style={{ width: `${(f.usd / (rep.features[0]!.usd || 1)) * 100}%` }} /></span>
                  <span className="u-num tnum">{formatUsd(f.usd)}</span>
                  <span className="u-share muted">{share(f.usd, rep.total)}</span>
                </div>
              ))}
              {rep.features.length === 0 && <EmptyState title="Nothing yet" />}
            </section>
            <section className="sec u-card" aria-label="Paid with" data-setting="usage.by-route">
              <h2 className="sec-title">Paid with</h2>
              {rep.routes.map((r) => (
                <div key={r.route} className="u-row route">
                  <span className="badge u-chip">{routeName(r.route)}</span>
                  <span className="grow muted">{r.calls.toLocaleString()} {r.calls === 1 ? 'call' : 'calls'}</span>
                  <span className={r.included ? 'muted' : 'u-num tnum'}>{r.included ? 'Included' : formatUsd(r.usd)}</span>
                </div>
              ))}
              {rep.routes.length === 0 && <EmptyState title="Nothing yet" />}
              {rep.unpriced && <p className="hint desc">Some models have no known price: their calls are counted, their cost shows as $0, and daily caps only count models with a known price.</p>}
            </section>
          </div>
        </>
      ))}

      {data?.breakdown && <Sec title="Details" setting="usage.details"><Details data={data} /></Sec>}

      <BudgetEditor spend={limitRows} total={total} perBot={perBot} agents={agents} />
    </>
  )
}

/** Headline total, change vs the previous period, and the stacked-by-Bot bars (plain divs; the label and the hidden table carry the numbers). */
function Headline({ rep, agents, colorOf, name }: { rep: UsageRangeResponse; agents: Agent[]; colorOf(id: string): string; name(id: string): string }) {
  const head = RANGE_HEAD[rep.range]
  const delta = deltaText(rep.total, rep.prevTotal, head.prev, formatUsd)
  const top = niceTop(Math.max(0, ...rep.buckets.map((b) => b.usd)))
  const n = rep.buckets.length
  const tick = n <= 12 ? 1 : n <= 24 ? 4 : 5
  const label = chartSummary(rep, name, formatUsd)
  const botIds = [...new Set(rep.buckets.flatMap((b) => Object.keys(b.byBot)))]
  const legend = agents.filter((a) => botIds.includes(a.id))
  const days = rep.range === 'today' ? 1 : n
  return (
    <section className="sec u-card u-head" aria-label="Spend" data-setting="usage.today">
      <div className="u-total">
        <span className="muted">{head.head}</span>
        <span className="u-big tnum">{formatUsd(rep.total)}</span>
        {delta && <span className={`badge ${delta.up ? 'warn' : 'ok'}`}>{delta.text}</span>}
        <span className="muted u-sub">{rep.range === 'today' ? 'Day in progress' : `${formatUsd(rep.total / days)} per day on average`}<br />{rep.calls.toLocaleString()} calls</span>
      </div>
      <div className="u-chartwrap" data-setting="usage.chart">
        {legend.length > 0 && <div className="u-legend-row">{legend.map((a) => <span key={a.id}><i className="u-dot" style={{ background: colorOf(a.id) }} />{a.name}</span>)}</div>}
        <div className="u-plot">
          <div className="u-y" aria-hidden="true"><span style={{ bottom: '100%' }}>{formatUsd(top)}</span><span style={{ bottom: '50%' }}>{formatUsd(top / 2)}</span><span style={{ bottom: 0 }}>$0</span></div>
          <div className="u-bars" role="img" aria-label={label}>
            {rep.buckets.map((b, k) => (
              <div key={b.key} className="u-col" title={`${bucketLabel(b.key)}: ${formatUsd(b.usd)}`}>
                <div className="u-stack">
                  {Object.entries(b.byBot).filter(([, v]) => v > 0).sort(([a], [c]) => a.localeCompare(c)).map(([id, v]) => <span key={id} style={{ height: `${Math.max(1, (v / top) * 100)}%`, background: colorOf(id) }} />)}
                </div>
                <span className="u-x" aria-hidden="true">{k % tick === (n - 1) % tick ? bucketLabel(b.key) : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead><tr><th>{rep.range === 'today' ? 'Hour' : 'Day'}</th><th>Total</th><th>By Bot</th></tr></thead>
        <tbody>{rep.buckets.map((b) => <tr key={b.key}><td>{bucketLabel(b.key)}</td><td>{formatUsd(b.usd)}</td><td>{Object.entries(b.byBot).filter(([, v]) => v > 0).map(([id, v]) => `${name(id)} ${formatUsd(v)}`).join(', ')}</td></tr>)}</tbody>
      </table>
    </section>
  )
}

const cleaned = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, Number(v)]).filter(([, n]) => n !== 0))
const toStr = (r: Record<string, number | undefined> | undefined, ids: readonly string[]) => Object.fromEntries(ids.map((k) => [k, String(r?.[k] ?? 0)]))

function BudgetEditor({ spend, total, perBot: botToday, agents }: { spend: ReturnType<typeof budgetRows>; total: number; perBot: Record<string, number>; agents: Agent[] }) {
  const { settings, patchSettings, devMode } = useApp()
  const sb = settings.budget
  const [perBot, setPerBot] = useState(String(sb.dailyUsdPerBot))
  const [totalCap, setTotalCap] = useState(String(sb.dailyUsdTotal))
  const [prov, setProv] = useState(() => toStr(sb.perProvider, PROVIDER_IDS))
  const [feat, setFeat] = useState(() => toStr(sb.perFeature, BUDGET_FEATURES))
  const hardStop = sb.hardStop
  const topBot = [...agents].sort((a, b) => (botToday[b.id] ?? 0) - (botToday[a.id] ?? 0))[0]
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
        <div className="stack gap-1">
          <div className="row"><span className="grow">All Bots today</span></div>
          <Bar spent={total} cap={sb.dailyUsdTotal} />
          {topBot && <><div className="row"><span className="grow">{topBot.name} today (each Bot)</span></div><Bar spent={botToday[topBot.id] ?? 0} cap={sb.dailyUsdPerBot} /></>}
        </div>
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
