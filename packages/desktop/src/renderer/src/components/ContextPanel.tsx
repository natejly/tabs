import type { Agent, ContextKind, ContextResponse, CtxPanelResponse, ExactRequest, SystemPromptResponse, ToolSearchMode } from '@boathouse/protocol'
import { TOOL_SEARCH_MODES } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { groupManifest, isOn, legendRows, pctOf, switchPatch, targetOf, tocRows, type ScopeKey } from '../lib/ctxpanel'
import { TOOL_SEARCH_LABELS } from '../lib/context'
import { formatTokens } from '../lib/format'
import { ErrorBanner } from '../pages/common'
import { EmptyState, Skeleton, Switch } from '../ui'
import type { Tab } from './RightPane'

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
          <EmptyState title="The server did not send a breakdown" />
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
            <EmptyState title="Nothing in this category." />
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
                      <p className="hint tnum">tokens: {s.tokens}{s.cachedTokens > 0 ? ` · cached: ${s.cachedTokens}` : ''}</p>
                      <p className="hint">group: {s.group} · kind: {s.kind}</p>
                      {s.plugin && <p className="hint">plugin: {s.plugin}</p>}
                      {ctx.breakpoints?.includes(s.id) && <span className="badge">cache breakpoint</span>}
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

      {active !== 'manifest' && active !== 'request' && active !== 'scope' && <SystemPromptView agentId={agent.id} turnKey={`${agent.currentSessionId}:${ctx?.lastTurnAt ?? 0}`} />}

      {active === 'scope' && (
        <Scope agentId={agent.id} panel={panel} base={ctx} onChange={(p) => { setPanel(p); api.context(agent.id).then(setCtx).catch(() => {}) }} onError={setPanelErr} />
      )}
    </>
  )
}

/** The window as one slim stacked bar plus a column legend. Unused space stays as track. */
export function ContextMeter({ ctx }: { ctx: ContextResponse | null }) {
  if (!ctx) return <section className="pane-section"><h3 className="pane-title">Context window</h3><Skeleton lines={4} /></section>
  if (!ctx.sources) return <section className="pane-section"><h3 className="pane-title">Context window</h3><EmptyState title="The server did not send a breakdown" /></section>
  const rows = legendRows(ctx.sources)
  return (
    <section className="pane-section">
      <h3 className="pane-title">Context window</h3>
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
      <p className="hint">{ctx.model}</p>
      {ctx.compaction && <p className="hint tnum">Summarized {ctx.compaction.turns} turns: {tok(ctx.compaction.before)} {'->'} {tok(ctx.compaction.after)}</p>}
    </section>
  )
}

function ManifestTab({ panel, open }: { panel: CtxPanelResponse | null; open(i: CtxPanelResponse['manifest'][number]): void }) {
  const groups = groupManifest(panel?.manifest ?? [])
  return (
    <section className="pane-section">
      <h3 className="pane-title">Last reply: what went in</h3>
      {panel === null ? <Skeleton lines={2} /> : groups.length === 0 ? (
        <EmptyState title="Nothing from memory, files or the index was used." />
      ) : groups.map((g) => (
        <div key={g.how} className="stack gap-1">
          <h4 className="pane-subtitle">{g.title}</h4>
          <ul className="list compact">
            {g.items.map((i) => (
              <li key={`${i.how}:${i.kind}:${i.id}`}>
                {targetOf(i) ? (
                  <button data-nav-item="" className="pane-row" onClick={() => open(i)} title={`Open ${i.kind}`}>
                    <span className="badge">{i.kind}</span><span className="grow truncate">{i.label}</span><span className="hint">open</span>
                  </button>
                ) : <span className="row gap"><span className="badge">{i.kind}</span><span className="grow truncate">{i.label}</span></span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

/** Dev mode: the system prompt the next owner turn is sent, read-only. */
function SystemPromptView({ agentId, turnKey }: { agentId: string; turnKey: string }) {
  const [sys, setSys] = useState<SystemPromptResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { setSys(null) }, [turnKey, agentId])
  const load = async () => { setBusy(true); setErr(null); try { setSys(await api.systemPrompt(agentId)) } catch (e) { setErr(e) } finally { setBusy(false) } }
  const copy = async () => { if (!sys) return; try { await navigator.clipboard.writeText(sys.blocks.map((b) => b.text).join('\n\n')); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch (e) { setErr(e) } }
  return (
    <section className="pane-section">
      <div className="row gap"><h3 className="pane-title grow">System prompt</h3></div>
      <p className="hint">What the next message in this chat sends as the system prompt, with secrets removed.</p>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="row gap wrap">
        <button className="btn sm" disabled={busy} aria-busy={busy} onClick={load}>{sys ? 'Refresh' : 'View'}</button>
        {sys && <button className="btn sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
      </div>
      {sys && (
        <div className="stack gap-1">
          <p className="hint tnum">{sys.chars.toLocaleString()} characters · ~{Math.ceil(sys.chars / 4).toLocaleString()} tokens · {sys.blocks.length} blocks</p>
          {sys.blocks.map((b, i) => (
            <details key={i} className="cp-json" open={i === 0}><summary>Block {i + 1}{b.cached ? ' (cache breakpoint)' : ''} · {b.text.length.toLocaleString()} chars</summary><pre>{b.text}</pre></details>
          ))}
        </div>
      )}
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
      <div className="row gap"><h3 className="pane-title grow">Exact request</h3></div>
      <p className="hint">The last request sent to the model, with secrets and tokens removed. Vault values show as placeholders.</p>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="row gap wrap">
        <button className="btn sm" disabled={!ready || busy} aria-busy={busy} onClick={() => get(false)}>{req ? 'Refresh' : 'View'}</button>
        <button className="btn sm" disabled={!ready || busy} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        <button className="btn sm" disabled={!ready || busy} onClick={download}>Download</button>
      </div>
      {!ready && <p className="hint">Send a message in this chat first.</p>}
      {req && (
        <div className="stack gap-1">
          <p className="hint tnum">{req.model} · {req.system.length} system blocks · {req.tools.length} tools · {req.messages.length} messages</p>
          {block('System blocks', req.system, req.system.length)}
          {block('Tools', req.tools, req.tools.length)}
          {block('Messages', req.messages, req.messages.length)}
          {req.truncated > 0 && !full && <button className="btn sm ghost" onClick={() => get(true)}>Show all ({req.truncated} shortened)</button>}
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
      <div className="row gap"><h3 className="pane-title grow">Scope for this chat</h3>
        {customised && <button className="btn sm ghost" disabled={busy} onClick={() => set(Object.fromEntries(Object.keys(panel.scope).map((k) => [k, null])))}>Reset</button>}
      </div>
      <p className="hint">Applies to this chat only, from the next message. {base ? 'The Bot\'s own settings are not changed.' : ''}</p>
      <ul className="list compact">
        {sw('ownWakeLines', 'Memory', "The Bot's own memory in the prompt")}
        {sw('sharedWakeLines', 'Shared memory', 'What every Bot knows about you')}
        {sw('filesInlineTokens', 'Files inline', 'Small files pasted in full; others stay listed')}
        <li className="cp-scope">
          <div className="grow stack"><span>Context index</span><span className="hint">A table of contents instead of pasted files</span></div>
          <Switch label="Context index" checked={panel.effective.contextIndex} disabled={busy} onChange={(v) => set({ contextIndex: v })} />
        </li>
        <li className="cp-scope col">
          <div className="stack"><label htmlFor="cp-ts">Tool search</label><span className="hint">How rarely-used tools are loaded</span></div>
          <select id="cp-ts" className="input sm" value={panel.effective.toolSearch} disabled={busy} onChange={(e) => set({ toolSearch: e.target.value as ToolSearchMode })}>
            {TOOL_SEARCH_MODES.map((m) => <option key={m} value={m}>{TOOL_SEARCH_LABELS[m]}</option>)}
          </select>
        </li>
      </ul>
    </section>
  )
}
