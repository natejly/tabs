import type { Agent, ContextKind, ContextResponse, CtxPanelResponse, ExactRequest, ToolSearchMode } from '@boathouse/protocol'
import { ProviderLogo } from './ProviderLogo'
import { TOOL_SEARCH_MODES } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { groupManifest, isOn, legendRows, pctOf, switchPatch, targetOf, tocRows, type ScopeKey } from '../lib/ctxpanel'
import { TOOL_SEARCH_LABELS } from '../lib/context'
import { formatTokens } from '../lib/format'
import { ErrorBanner } from '../pages/common'
import { EmptyState, Skeleton, Switch, Button, Select, Tip } from '../ui'
import { SystemPromptView } from './SystemPromptView'
import type { PanelName as Tab } from '../lib/stage'
import { t } from '../../../shared/i18n'

type ActiveTab = ContextKind | 'manifest' | 'request' | 'scope'

const tok = (n: number) => formatTokens(n)

/** Where this chat's context goes. Counts come from the server; this only draws them. */
export function ContextPanel({ agent, onTab }: { agent: Agent; onTab(t: Tab): void }) {
  const { navigate, openBeside } = useApp()
  const [ctx, setCtx] = useState<ContextResponse | null>(null)
  const [panel, setPanel] = useState<CtxPanelResponse | null>(null)
  const [ctxErr, setCtxErr] = useState<unknown>(null)
  const [panelErr, setPanelErr] = useState<unknown>(null)
  const [active, setActive] = useState<ActiveTab>('chat')
  const [sysOpen, setSysOpen] = useState(false) // the system prompt is only fetched once opened
  const load = useCallback(() => {
    setCtxErr(null); setPanelErr(null)
    api.context(agent.id).then(setCtx).catch((e) => { setCtxErr(e); setCtx(null) })
    api.ctxPanel(agent.id).then(setPanel).catch((e) => {
      // 404 = no request yet, not a real error
      const is404 = e && typeof e === 'object' && 'status' in e && (e as { status: number }).status === 404
      if (!is404) setPanelErr(e)
      setPanel(null)
    })
  }, [agent.id, agent.currentSessionId])
  // Live: reload when a turn ends (status goes idle) and when the chat changes.
  useEffect(() => { if (agent.status === 'idle') load() }, [load, agent.status])
  const open = (i: Parameters<typeof targetOf>[0]) => {
    const t = targetOf(i)
    if (!t) return
    if (t.t === 'beside') openBeside(t.item, agent.id)
    else if (t.t === 'tab') onTab(t.tab)
    else navigate(t.to)
  }

  const rows = ctx?.sources ? tocRows(ctx.sources, ctx.window, panel?.manifest.length ?? 0) : []

  return (
    <>
      <ErrorBanner error={ctxErr} onRetry={load} onDismiss={() => setCtxErr(null)} />
      <ErrorBanner error={panelErr} onRetry={load} onDismiss={() => setPanelErr(null)} />
      <section className="pane-section">
        {ctx === null ? (
          <Skeleton lines={4} />
        ) : !ctx.sources ? (
          <EmptyState title={t('The server did not send a breakdown')} />
        ) : (
          <>
            <p className="cm-head tnum"><strong>{pctOf(ctx.used, ctx.window)}</strong><span className="hint">{tok(ctx.used)} / {tok(ctx.window)}</span></p>
            <div className="cm-bar" role="img" aria-label={`${pctOf(ctx.used, ctx.window)} of the context window used`}>
              {legendRows(ctx.sources).map((s) => <span key={s.id} className={`g-${s.group}`} style={{ width: `${Math.min(100, (s.tokens / ctx.window) * 100)}%` }} />)}
            </div>
            <table className="ctx-toc">
              <tbody>
                {rows.map((r) => (
                  <tr key={r.kind} className={active === r.kind ? 'active' : ''} onClick={() => setActive(r.kind)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActive(r.kind) } }}>
                    <td>{r.label}</td>
                    <td className="tnum">{r.count > 0 ? r.count : ''}</td>
                    <td className="tnum">{r.tokens > 0 ? tok(r.tokens) : '—'}</td>
                    <td className="tnum">{r.tokens > 0 ? r.pct : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {active !== 'manifest' && active !== 'request' && active !== 'scope' && ctx?.sources && (
        <section className="pane-section">
          {ctx.sources.filter((s) => s.kind === active).length === 0 ? (
            <EmptyState title={t('Nothing in this category.')} />
          ) : (
            <ul className="list compact">
              {ctx.sources.filter((s) => s.kind === active).map((s) => (
                <li key={s.id}>
                  <details className="ctx-source-row">
                    <summary>
                      <span className={`cp-dot g-${s.group}`} aria-hidden="true" />
                      <span className="grow truncate">{s.label}</span>
                      <span className="tnum hint">{tok(s.tokens)}</span>
                      <span className="tnum hint">{pctOf(s.tokens, ctx.window)}</span>
                    </summary>
                    <div className="ctx-source-detail">
                      <p className="hint tnum">{t('tokens: {tokens}{v1}', { tokens: s.tokens, v1: s.cachedTokens > 0 ? ` · cached: ${s.cachedTokens}` : '' })}</p>
                      <p className="hint">{t('group: {group} · kind: {kind}', { group: s.group, kind: s.kind })}</p>
                      {s.plugin && <p className="hint">{t('plugin: {plugin}', { plugin: s.plugin })}</p>}
                      {ctx.breakpoints?.includes(s.id) && <span className="badge">{t('cache breakpoint')}</span>}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {active === 'manifest' && (
        <ManifestTab panel={panel} open={open} />
      )}

      {active === 'request' && (
        <ExactRequestView agentId={agent.id} ready={panel?.hasRequest ?? false} turnKey={`${agent.currentSessionId}:${ctx?.lastTurnAt ?? 0}`} />
      )}

      {active !== 'manifest' && active !== 'request' && active !== 'scope' && (
        <section className="pane-section">
          <details open={sysOpen} onToggle={(e) => setSysOpen(e.currentTarget.open)}>
            <summary className="pane-title">{t('System prompt')}</summary>
            {sysOpen && <SystemPromptView key={`${agent.currentSessionId}:${ctx?.lastTurnAt ?? 0}`} agentId={agent.id} />}
          </details>
        </section>
      )}

      {active === 'scope' && (
        <Scope agentId={agent.id} panel={panel} base={ctx} onChange={(p) => { setPanel(p); api.context(agent.id).then(setCtx).catch(() => {}) }} onError={setPanelErr} />
      )}
    </>
  )
}

/** The window as one slim stacked bar plus a column legend. Unused space stays as track. */
export function ContextMeter({ ctx }: { ctx: ContextResponse | null }) {
  if (!ctx) return <section className="pane-section"><h3 className="pane-title">{t('Context window')}</h3><Skeleton lines={4} /></section>
  if (!ctx.sources) return <section className="pane-section"><h3 className="pane-title">{t('Context window')}</h3><EmptyState title={t('The server did not send a breakdown')} /></section>
  const rows = legendRows(ctx.sources)
  return (
    <section className="pane-section">
      <h3 className="pane-title">{t('Context window')}</h3>
      <p className="cm-head tnum"><strong>{pctOf(ctx.used, ctx.window)}</strong><span className="hint">{tok(ctx.used)} / {tok(ctx.window)}</span></p>
      <div className="cm-bar" role="img" aria-label={`${pctOf(ctx.used, ctx.window)} of the context window used`}>
        {rows.map((s) => <span key={s.id} className={`g-${s.group}`} style={{ width: `${Math.min(100, (s.tokens / ctx.window) * 100)}%` }} />)}
      </div>
      <ul className="cm-legend">
        {rows.map((s) => (
          <li key={s.id}>
            <span className={`cp-dot g-${s.group}`} aria-hidden="true" />
            <span className="truncate" title={s.label}>{s.label}</span>
            <span className="tnum">{tok(s.tokens)}</span>
            <span className="tnum hint">{pctOf(s.tokens, ctx.window)}</span>
            <span className="cm-tag">{s.cachedTokens >= s.tokens ? 'cached' : ''}</span>
          </li>
        ))}
      </ul>
      <p className="hint row gap"><ProviderLogo model={ctx.model} size={12} />{ctx.model}</p>
      {ctx.compaction && <p className="hint tnum">{t('Summarized {turns} turns: {v1} -> {v2}', { turns: ctx.compaction.turns, v1: tok(ctx.compaction.before), v2: tok(ctx.compaction.after) })}</p>}
    </section>
  )
}

function ManifestTab({ panel, open }: { panel: CtxPanelResponse | null; open(i: CtxPanelResponse['manifest'][number]): void }) {
  const groups = groupManifest(panel?.manifest ?? [])
  return (
    <section className="pane-section">
      <h3 className="pane-title">{t('Last reply: what went in')}</h3>
      {panel === null ? <Skeleton lines={2} /> : groups.length === 0 ? (
        <EmptyState title={t('Nothing from memory, files or the index was used.')} />
      ) : groups.map((g) => (
        <div key={g.how} className="stack gap-1">
          <h4 className="pane-subtitle">{g.title}</h4>
          <ul className="list compact">
            {g.items.map((i) => (
              <li key={`${i.how}:${i.kind}:${i.id}`}>
                {targetOf(i) ? (
                  <Tip label={`Open ${i.kind}`}><button data-nav-item="" className="pane-row" onClick={() => open(i)}>
                    <span className="badge">{i.kind}</span><span className="grow truncate">{i.label}</span><span className="hint">{t('open')}</span>
                  </button></Tip>
                ) : <span className="row gap"><span className="badge">{i.kind}</span><span className="grow truncate">{i.label}</span></span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

function ExactRequestView({ agentId, ready, turnKey }: { agentId: string; ready: boolean; turnKey: string }) {
  const [req, setReq] = useState<ExactRequest | null>(null)
  const [full, setFull] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [copied, setCopied] = useState(false)
  const get = useCallback(async (all: boolean) => {
    setBusy(true); setErr(null)
    try { const r = await api.exactRequest(agentId, all); setReq(r); setFull(all); return r } catch (e) { setErr(e); return null } finally { setBusy(false) }
  }, [agentId])
  useEffect(() => { setReq(null); setFull(false) }, [turnKey, agentId])
  // Copy and download always carry the whole request, not the shortened view.
  const whole = async () => JSON.stringify(full && req ? req : await get(true), null, 2)
  const copy = async () => { const t = await whole(); try { await navigator.clipboard.writeText(t); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch (e) { setErr(e) } }
  const download = async () => {
    const url = URL.createObjectURL(new Blob([await whole()], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = `request-${agentId.replace(/[^\w-]/g, '').slice(0, 8) || 'chat'}.json`; a.click(); URL.revokeObjectURL(url)
  }
  const block = (title: string, v: unknown, n?: number) => (
    <details className="cp-json"><summary>{title}{n !== undefined ? ` (${n})` : ''}</summary><pre>{JSON.stringify(v, null, 2)}</pre></details>
  )
  return (
    <section className="pane-section">
      <div className="row gap"><h3 className="pane-title grow">{t('Exact request')}</h3></div>
      <p className="hint">{t('The last request sent to the model, with secrets and tokens removed. Vault values show as placeholders.')}</p>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="row gap wrap">
        <Button disabled={!ready || busy} loading={busy} onClick={() => get(false)} size="sm">{req ? t('Refresh') : t('View')}</Button>
        <Button disabled={!ready || busy} onClick={copy} size="sm">{copied ? t('Copied') : t('Copy')}</Button>
        <Button disabled={!ready || busy} onClick={download} size="sm">{t('Download')}</Button>
      </div>
      {!ready && <p className="hint">{t('Send a message in this chat first.')}</p>}
      {req && (
        <div className="stack gap-1">
          <p className="hint tnum">{t('{model} · {length} system blocks · {length2} tools · {length3} messages', { model: req.model, length: req.system.length, length2: req.tools.length, length3: req.messages.length })}</p>
          {block('System blocks', req.system, req.system.length)}
          {block('Tools', req.tools, req.tools.length)}
          {block('Messages', req.messages, req.messages.length)}
          {req.truncated > 0 && !full && <Button onClick={() => get(true)} variant="ghost" size="sm">{t('Show all ({truncated} shortened)', { truncated: req.truncated })}</Button>}
        </div>
      )}
    </section>
  )
}

function Scope({ agentId, panel, base, onChange, onError }: { agentId: string; panel: CtxPanelResponse | null; base: ContextResponse | null; onChange(p: CtxPanelResponse): void; onError(e: unknown): void }) {
  const [busy, setBusy] = useState(false)
  if (!panel) return null
  const set = async (patch: Record<string, unknown>) => {
    setBusy(true)
    try { onChange(await api.setChatScope(agentId, patch)) } catch (e) { onError(e) } finally { setBusy(false) }
  }
  const sw = (k: ScopeKey, label: string, hint: string) => (
    <li key={k} className="cp-scope">
      <div className="grow stack"><span>{label}</span><span className="hint">{hint}</span></div>
      <Switch label={label} checked={isOn(panel.effective, k)} disabled={busy} onChange={(on) => set(switchPatch(k, on))} />
    </li>
  )
  const customised = Object.keys(panel.scope).length > 0
  return (
    <section className="pane-section">
      <div className="row gap"><h3 className="pane-title grow">{t('Scope for this chat')}</h3>
        {customised && <Button disabled={busy} onClick={() => set(Object.fromEntries(Object.keys(panel.scope).map((k) => [k, null])))} variant="ghost" size="sm">{t('Reset')}</Button>}
      </div>
      <p className="hint">{t('Applies to this chat only, from the next message. {v0}', { v0: base ? 'The Bot\'s own settings are not changed.' : '' })}</p>
      <ul className="list compact">
        {sw('ownWakeLines', 'Memory', "The Bot's own memory in the prompt")}
        {sw('sharedWakeLines', 'Shared memory', 'What every Bot knows about you')}
        {sw('filesInlineTokens', 'Files inline', 'Small files pasted in full; others stay listed')}
        <li className="cp-scope">
          <div className="grow stack"><span>{t('Context index')}</span><span className="hint">{t('A table of contents instead of pasted files')}</span></div>
          <Switch label={t('Context index')} checked={panel.effective.contextIndex} disabled={busy} onChange={(v) => set({ contextIndex: v })} />
        </li>
        <li className="cp-scope col">
          <div className="stack"><label htmlFor="cp-ts">{t('Tool search')}</label><span className="hint">{t('How rarely-used tools are loaded')}</span></div>
          <Select id="cp-ts" label={t('Tool search')} className="inline" value={panel.effective.toolSearch} disabled={busy} onChange={(v) => set({ toolSearch: v as ToolSearchMode })} options={TOOL_SEARCH_MODES.map((m) => ({ value: m, label: TOOL_SEARCH_LABELS[m] }))} />
        </li>
      </ul>
    </section>
  )
}
