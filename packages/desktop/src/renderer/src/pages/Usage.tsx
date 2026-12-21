import { BUDGET_FEATURES, PROVIDER_IDS } from '@boathouse/protocol'
import type { Agent, Budget, UsageGroup, UsageRange, UsageRangeResponse, UsageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { UsageModels } from './UsageModels'
import { UsageLimits } from './UsageLimits'
import { api, errText } from '../api'
import { useApp } from '../context'
import { isMock, mockUsage, mockUsageRange } from '../lib/mock'
import { METRIC_OPTIONS, RANGE_DAYS, RANGE_HEAD, RANGE_OPTIONS, rangeFromKey, type UsageMetric, FEATURE_NAMES, bucketLabel, chartSummary, deltaText, niceTop, routeName, share } from '../lib/usageView'
import { botColorOf } from '../lib/botColor'
import { ProviderLogo } from '../components/ProviderLogo'
import { Icon } from '../components/icons'
import { modelName, useProviders } from '../components/ModelSelect'
import { budgetBar, budgetRows, FEATURE_LABELS, formatTokens, formatUsd, PROVIDER_LABELS } from '../lib/format'
import { Avatar, Banner, EmptyState, Field, Segmented, Skeleton, SkeletonList, Switch, Button, Select } from '../ui'
import { SettingRow, rowShown } from './settingRow'
import { ErrorBanner, Sec } from './common'
import { USAGE_OTHER } from '../lib/artColors'
import { t, tn, localeTag } from '../../../shared/i18n'

const GROUPS: { value: UsageGroup; label: string }[] = [
  { value: 'day', get label() { return t('Day') } }, { value: 'model', get label() { return t('Model') } }, { value: 'payer', get label() { return t('Paid with') } },
  { value: 'bot', get label() { return t('Bot') } }, { value: 'feature', get label() { return t('Feature') } }, { value: 'chat', get label() { return t('Chat') } },
]
const PAYERS: Record<string, string> = { chatgpt_plan: 'ChatGPT plan', claude_plan: 'Claude plan', openai_key: 'OpenAI API key', anthropic_key: 'Anthropic API key', fireworks_key: 'Fireworks API key', claude_code: 'Claude Code', codex: 'Codex', cursor: 'Cursor', local: 'Local', opencode_key: 'OpenCode' }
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
      <Field label={t('Group by')}>
        {(id) => <Select id={id} label={t('Group by')} value={group} options={GROUPS} onChange={(v) => setGroup(v as UsageGroup)} />}
      </Field>
      {rows.length === 0 ? <EmptyState title={t('No calls recorded in this range')} /> : (
        <table className="table">
          <thead><tr><th>{GROUPS.find((g) => g.value === group)!.label}</th><th className="num">{t('Calls')}</th><th className="num">{t('Tokens in')}</th><th className="num">{t('Tokens out')}</th><th className="num">{t('Cost')}</th></tr></thead>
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
        <div className={`progress-bar ${b.level}`} style={{ '--p': b.pct / 100 } as CSSProperties} />
      </div>
      <span className={`usage-bar-label tnum ${b.level === 'ok' ? 'muted' : ''}`}>{b.label}</span>
    </div>
  )
}

/** Chart colour of a Bot id is its Crewmate colour (lib/botColor.ts); unknown ids (deleted Bots, '' = no Bot) are grey. */
const OTHER = USAGE_OTHER

/** The "See usage" view: spend by day, Bot, model and plan. The limits themselves are in Models > Spending. */
export function Usage({ onBack }: { onBack?(): void } = {}) {
  const { agents, settings } = useApp()
  const { list } = useProviders()
  const [range, setRange] = useState<UsageRange>('7d')
  const [metric, setMetric] = useState<UsageMetric>('cost')
  const [hourly, setHourly] = useState(false)
  const [rep, setRep] = useState<UsageRangeResponse | null>(null)
  const [data, setData] = useState<UsageResponse | null>(null)
  const [error, setError] = useState<unknown>(null)
  const ids = agents.map((a) => a.id)

  const load = useCallback(async () => {
    setError(null)
    try {
      if (isMock()) { setRep(mockUsageRange(ids, range)); setData(mockUsage(ids)); return }
      const [r, d] = await Promise.all([api.usageRange(range, hourly ? 'hour' : 'day'), api.usage(RANGE_DAYS[range])])
      setRep(r); setData(d)
    } catch (e) { setError(e) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, hourly, ids.join(',')])
  useEffect(() => { setRep(null); void load() }, [load])
  useEffect(() => { // spend moves as Bots work: re-read quietly while the page is open (no blanking, no flash)
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30_000)
    return () => clearInterval(t)
  }, [load])

  useEffect(() => { // page keys, like the composer's: C / T / L switch the view, Mod+Shift+1-5 the period (a field keeps its letters)
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="dialog"]'))) return
      const k = e.key.toLowerCase()
      const mod = (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey
      if (!mod && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (k === 'c' || k === 't' || k === 'l')) { setMetric(k === 'c' ? 'cost' : k === 't' ? 'tokens' : 'limits'); e.preventDefault() }
      else if (mod) { const r = rangeFromKey(e.code); if (r) { setRange(r); e.preventDefault() } }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const name = (id: string) => (id ? agents.find((a) => a.id === id)?.name ?? 'Removed Bot' : 'No Bot')
  const colorOf = (id: string) => { const a = agents.find((x) => x.id === id); return a ? botColorOf(a) : OTHER }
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
      {onBack && <Button type="button" onClick={onBack} variant="ghost" size="sm" className="back"><span className="chev chev-back"><Icon name="chevron" size={11} /></span> {t('Models')}</Button>}
      <div className="page-head">
        <h2 className="sec-title">{t('Usage')}</h2>
        <div className="page-actions">
          <Segmented label={t('View')} value={metric} options={METRIC_OPTIONS} onChange={setMetric} />
          <Segmented label={t('Period')} value={range} options={RANGE_OPTIONS} onChange={setRange} />
          {range !== '90d' && range !== 'today' && metric !== 'limits' && <Segmented label={t('Bars')} value={hourly ? 'hour' : 'day'} options={[{ value: 'day', label: t('Daily') }, { value: 'hour', label: t('Hourly') }]} onChange={(v) => setHourly(v === 'hour')} />}
          <Button onClick={() => { setRep(null); void load() }}>{t('Refresh')}</Button>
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

      {metric === 'limits' && <UsageLimits />}
      {metric !== 'limits' && !unavailable && (!rep ? <SkeletonList rows={4} /> : (
        <>
          <Headline rep={rep} agents={agents} colorOf={colorOf} name={name} metric={metric} />
          <div className="u-cols">
            <section className="sec u-card" aria-label={t('By Bot')}>
              <h2 className="sec-title">{t('By Bot')}</h2>
              {rep.bots.length === 0 ? <EmptyState title={t('No usage in this period')} /> : rep.bots.map((b) => {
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
            <section className="sec u-card" aria-label={t('By model')}>
              <h2 className="sec-title">{t('By model')} <span className="u-legend muted"><i className="u-key main" />{t('Main')} <i className="u-key bg" />{t('Background')}</span></h2>
              {rep.models.length === 0 ? <EmptyState title={t('No usage in this period')} /> : rep.models.map((m) => {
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
                    <span className="u-num tnum">{plan ? t('Included') : formatUsd(m.usd)}</span>
                  </div>
                )
              })}
            </section>
          </div>
          <div className="u-cols">
            <section className="sec u-card" aria-label={t('Where it goes')}>
              <h2 className="sec-title">{t('Where it goes')}</h2>
              {rep.features.map((f) => (
                <div key={f.key} className="u-row feat">
                  <span className="u-name">{FEATURE_NAMES[f.key]}</span>
                  <span className="u-track" aria-hidden="true"><span style={{ width: `${(f.usd / (rep.features[0]!.usd || 1)) * 100}%` }} /></span>
                  <span className="u-num tnum">{formatUsd(f.usd)}</span>
                  <span className="u-share muted">{share(f.usd, rep.total)}</span>
                </div>
              ))}
              {rep.features.length === 0 && <EmptyState title={t('Nothing yet')} />}
            </section>
            {rep.cache.input + rep.cache.cacheRead > 0 && (
              <section className="sec u-card" aria-label={t('Prompt cache')}>
                <h2 className="sec-title">{t('Prompt cache')}</h2>
                <div className="u-row"><span className="grow muted">{t('Cache hit rate')}</span><span className="u-num tnum">{Math.round(rep.cache.hitRate * 100)}%</span></div>
                <div className="u-row"><span className="grow muted">{t('Saved by cache reads')}</span><span className="u-num tnum">{formatUsd(rep.cache.savedUsd)}</span></div>
                <div className="u-row"><span className="grow muted">{t('Read / written / uncached tokens')}</span><span className="u-num tnum">{[rep.cache.cacheRead, rep.cache.cacheWrite, rep.cache.input].map((n) => n.toLocaleString(localeTag())).join(' / ')}</span></div>
              </section>
            )}
            {rep.speed.some((x) => x.key !== 'standard') && (
              <section className="sec u-card" aria-label={t('By speed')}>
                <h2 className="sec-title">{t('By speed')}</h2>
                {rep.speed.map((x) => (
                  <div key={x.key} className="u-row"><span className="grow">{x.key === 'standard' ? t('Standard') : x.key[0]!.toUpperCase() + x.key.slice(1)}</span><span className="muted">{t('{v0} calls · {v1}', { v0: x.calls.toLocaleString(localeTag()), v1: formatTokens(x.tokens) })}</span><span className="u-num tnum">{formatUsd(x.usd)}</span></div>
                ))}
              </section>
            )}
            {rep.costByType.input + rep.costByType.output + rep.costByType.cacheRead + rep.costByType.cacheWrite > 0 && (
              <section className="sec u-card" aria-label={t('Cost by type')}>
                <h2 className="sec-title">{t('Cost by type')}</h2>
                {([['Input', rep.costByType.input], ['Output', rep.costByType.output], ['Cache reads', rep.costByType.cacheRead], ['Cache writes', rep.costByType.cacheWrite]] as const).map(([l, v]) => (
                  <div key={l} className="u-row"><span className="grow muted">{l}</span><span className="u-num tnum">{formatUsd(v)}</span></div>
                ))}
              </section>
            )}
            <section className="sec u-card" aria-label={t('Paid with')}>
              <h2 className="sec-title">{t('Paid with')}</h2>
              {rep.routes.map((r) => (
                <div key={r.route} className="u-row route">
                  <span className="badge u-chip">{routeName(r.route)}</span>
                  <span className="grow muted">{r.calls.toLocaleString(localeTag())} {r.calls === 1 ? 'call' : 'calls'}</span>
                  <span className={r.included ? 'muted' : 'u-num tnum'}>{r.included ? t('Included') : formatUsd(r.usd)}</span>
                </div>
              ))}
              {rep.routes.length === 0 && <EmptyState title={t('Nothing yet')} />}
              {rep.unpriced && <p className="hint desc">{t('Some models have no known price: their calls are counted, their cost shows as $0, and daily caps only count models with a known price.')}</p>}
            </section>
          </div>
        </>
      ))}

      {metric !== 'limits' && rep && <UsageModels rep={rep} />}
      {metric !== 'limits' && data?.breakdown && <Sec title={t('Details')}><Details data={data} /></Sec>}

    </>
  )
}

/** Headline total, change vs the previous period, and the stacked-by-Bot bars (plain divs; the label and the hidden table carry the numbers). */
function Headline({ rep, agents, colorOf, name, metric }: { rep: UsageRangeResponse; agents: Agent[]; colorOf(id: string): string; name(id: string): string; metric: UsageMetric }) {
  const head = RANGE_HEAD[rep.range]
  const tok = metric === 'tokens'
  const fmt = tok ? formatTokens : formatUsd
  const val = (b: UsageRangeResponse['buckets'][number]) => (tok ? b.tokens : b.usd)
  const per = (b: UsageRangeResponse['buckets'][number]) => (tok ? b.tokensByBot : b.byBot)
  const total = tok ? rep.buckets.reduce((s, b) => s + b.tokens, 0) : rep.total
  const delta = tok ? null : deltaText(rep.total, rep.prevTotal, head.prev, formatUsd)
  const top = niceTop(Math.max(0, ...rep.buckets.map(val)))
  const n = rep.buckets.length
  const hourlyMulti = rep.granularity === 'hour' && n > 24
  const tick = hourlyMulti ? 24 : n <= 12 ? 1 : n <= 24 ? 4 : 5
  const label = tok ? `Tokens by Bot, ${bucketLabel(rep.buckets[0]?.key ?? '')} to ${bucketLabel(rep.buckets.at(-1)?.key ?? '')}. Total ${fmt(total)}.` : chartSummary(rep, name, fmt)
  const botIds = [...new Set(rep.buckets.flatMap((b) => Object.keys(per(b))))]
  const legend = agents.filter((a) => botIds.includes(a.id))
  const days = rep.range === 'today' ? 1 : hourlyMulti ? n / 24 : n
  return (
    <section className="sec u-card u-head" aria-label={t('Spend')}>
      <div className="u-total">
        <span className="muted">{tok ? head.head.replace('Spent', 'Processed') : head.head}</span>
        <span className="u-big tnum">{fmt(total)}</span>
        {delta && <span className={`badge ${delta.up ? 'warn' : 'ok'}`}>{delta.text}</span>}
        <span className="muted u-sub">{rep.range === 'today' ? t('Day in progress') : t('{amount} per day on average', { amount: fmt(total / days) })}<br />{tn(rep.calls, '{n} call', '{n} calls')}</span>
      </div>
      <div className="u-chartwrap">
        {legend.length > 0 && <div className="u-legend-row">{legend.map((a) => <span key={a.id}><i className="u-dot" style={{ background: colorOf(a.id) }} />{a.name}</span>)}</div>}
        <div className="u-plot">
          <div className="u-y" aria-hidden="true"><span style={{ bottom: '100%' }}>{fmt(top)}</span><span style={{ bottom: '50%' }}>{fmt(top / 2)}</span><span style={{ bottom: 0 }}>{fmt(0)}</span></div>
          <div className="u-bars" role="img" aria-label={label} style={n > 48 ? { gap: 1 } : undefined}>
            {rep.buckets.map((b, k) => (
              <div key={b.key} className="u-col" title={`${bucketLabel(b.key, true)}: ${fmt(val(b))}`}>
                <div className="u-stack">
                  {Object.entries(per(b)).filter(([, v]) => v > 0).sort(([a], [c]) => a.localeCompare(c)).map(([id, v]) => <span key={id} style={{ height: `${Math.max(1, (v / top) * 100)}%`, background: colorOf(id) }} />)}
                </div>
                <span className="u-x" aria-hidden="true">{hourlyMulti ? (b.key.endsWith('T00') ? bucketLabel(b.key.slice(0, 10)) : '') : k % tick === (n - 1) % tick ? bucketLabel(b.key) : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="sr-only"><table>
        <caption>{label}</caption>
        <thead><tr><th>{rep.granularity === 'hour' ? t('Hour') : t('Day')}</th><th>{t('Total')}</th><th>{t('By Bot')}</th></tr></thead>
        <tbody>{rep.buckets.map((b) => <tr key={b.key}><td>{bucketLabel(b.key, true)}</td><td>{fmt(val(b))}</td><td>{Object.entries(per(b)).filter(([, v]) => v > 0).map(([id, v]) => `${name(id)} ${fmt(v)}`).join(', ')}</td></tr>)}</tbody>
      </table></div> {/* a table ignores overflow:hidden, so the clip lives on a div */}
    </section>
  )
}

const cleaned = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, Number(v)]).filter(([, n]) => n !== 0))
const toStr = (r: Record<string, number | undefined> | undefined, ids: readonly string[]) => Object.fromEntries(ids.map((k) => [k, String(r?.[k] ?? 0)]))

/** Dev mode, Agent tuning: per-provider and per-feature daily caps. The everyday limits are in Models > Spending. */
export function DevCaps() {
  const { settings, patchSettings } = useApp()
  const sb = settings.budget
  const [spend, setSpend] = useState<ReturnType<typeof budgetRows>>([])
  useEffect(() => { api.usage(1).then((d) => setSpend(budgetRows(d.today, d.budget ?? settings.budget))).catch(() => {}) }, [settings.budget])
  const [prov, setProv] = useState(() => toStr(sb.perProvider, PROVIDER_IDS))
  const [feat, setFeat] = useState(() => toStr(sb.perFeature, BUDGET_FEATURES))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const bad = (v: string) => v.trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0
  const invalid = [...Object.values(prov), ...Object.values(feat)].some(bad)
  const next: Budget = { ...sb, perProvider: cleaned(prov), perFeature: cleaned(feat) }
  const dirty = JSON.stringify(next) !== JSON.stringify({ ...sb, perProvider: cleaned(toStr(sb.perProvider, PROVIDER_IDS)), perFeature: cleaned(toStr(sb.perFeature, BUDGET_FEATURES)) })
  const save = async () => {
    if (invalid) { setErr('Enter amounts of $0 or more'); return }
    setBusy(true); setErr(null)
    try { await patchSettings({ budget: next }); setSaved(true); setTimeout(() => setSaved(false), 1800) }
    catch (e) { setErr(errText(e)) }
    finally { setBusy(false) }
  }
  const row = (kind: string, id: string) => spend.find((r) => r.kind === kind && r.id === id)
  const num = (label: string, value: string, set: (v: string) => void, r?: ReturnType<typeof row>) => (
    <div key={label} className="stack gap-1">
      <Field label={label}>
        {(id) => <span className="row gap-1"><span aria-hidden="true">$</span><input id={id} type="number" min={0} step={0.5} inputMode="decimal" value={value} aria-invalid={bad(value)} onChange={(e) => { set(e.target.value); setErr(null) }} /></span>}
      </Field>
      {r && <Bar spent={r.spent} cap={r.cap} />}
    </div>
  )
  return (
    <Sec title={t('Spending caps')}>
      <div className="stack">
        <span className="hint">{t('Per provider, USD per day (0 = off)')}</span>
        <div className="budget-grid cols-4" data-setting="usage.cap-provider">
          {PROVIDER_IDS.filter((id) => id !== 'local' && id !== 'claude-cli').map((id) => num(PROVIDER_LABELS[id], prov[id], (v) => setProv((p) => ({ ...p, [id]: v })), row('provider', id)))}
        </div>
        <span className="hint">{t('Per feature, USD per day (0 = off)')}</span>
        <div className="budget-grid cols-4" data-setting="usage.cap-feature">
          {BUDGET_FEATURES.map((id) => num(FEATURE_LABELS[id], feat[id], (v) => setFeat((p) => ({ ...p, [id]: v })), row('feature', id)))}
        </div>
        {spend.filter((r) => r.kind === 'provider' && r.id === 'local').map((r) => (
          <div key={r.id} className="usage-row"><div className="row gap usage-who"><span className="truncate">{r.name}</span><span className="hint">{t('Provider')}</span></div><Bar spent={r.spent} cap={r.cap} /></div>
        ))}
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row gap">
          <span className="grow" />
          {saved && <span className="hint">{t('Saved')}</span>}
          <Button onClick={save} disabled={busy || !dirty} loading={busy} variant="primary">{t('Save caps')}</Button>
        </div>
      </div>
    </Sec>
  )
}
