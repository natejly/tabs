import type { Agent, ContextBlock, ContextResponse, CtxPanelResponse, ExactRequest, ToolSearchMode } from '@boathouse/protocol'
import { TOOL_SEARCH_MODES } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { cachedShare, contextTiles, groupManifest, isOn, pickTile, rowId, switchPatch, targetOf, windowUsed, type MapTile, type ScopeKey } from '../lib/ctxpanel'
import { TOOL_SEARCH_LABELS } from '../lib/context'
import { formatTokens } from '../lib/format'
import { ErrorBanner } from '../pages/common'
import { EmptyState, Skeleton, Switch } from '../ui'
import type { Tab } from './RightPane'

/** Where this chat's context goes. Counts come from the server; this only draws them. */
export function ContextPanel({ agent, onTab }: { agent: Agent; onTab(t: Tab): void }) {
  const { navigate, openBeside } = useApp()
  const [ctx, setCtx] = useState<ContextResponse | null>(null)
  const [panel, setPanel] = useState<CtxPanelResponse | null>(null)
  const [reply, setReply] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [sel, setSel] = useState<string>()
  const [block, setBlock] = useState<ContextBlock | null>(null)
  const load = useCallback(() => {
    setErr(null)
    api.context(agent.id).then(setCtx).catch((e) => { setErr(e); setCtx(null) })
    api.ctxPanel(agent.id).then(setPanel).catch((e) => { setErr(e); setPanel(null) })
    api.transcript(agent.id, undefined, 30, agent.currentSessionId)
      .then((r) => setReply([...r.entries].reverse().flatMap((e) => (e.body.kind === 'assistant_text' && !e.body.streaming ? [e.body.text] : []))[0] ?? null))
      .catch(() => setReply(null))
  }, [agent.id, agent.currentSessionId])
  // Live: reload when a turn ends (status goes idle) and when the chat changes.
  useEffect(() => { if (agent.status === 'idle') load() }, [load, agent.status])
  useEffect(() => { setSel(undefined); setBlock(null) }, [agent.id, agent.currentSessionId])
  useEffect(() => {
    if (!sel || !ctx || typeof document === 'undefined') return
    const row = contextTiles(ctx).find((t) => t.id === sel)?.rows[0]
    if (!row) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(rowId(row))?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [sel, ctx])
  const pick = (t: MapTile) => {
    setSel(t.id)
    const hit = pickTile(t)
    if (!hit.blockId) { setBlock(null); return }
    api.contextBlock(agent.id, hit.blockId).then(setBlock).catch((e) => setErr(e))
  }
  const open = (i: Parameters<typeof targetOf>[0]) => {
    const t = targetOf(i)
    if (!t) return
    if (t.t === 'beside') openBeside(t.item, agent.id)
    else if (t.t === 'tab') onTab(t.tab)
    else navigate(t.to)
  }
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <ContextMeter ctx={ctx} selected={sel} block={block} onSelect={pick} />
      <Manifest panel={panel} open={open} />
      <Preview text={reply} />
      <ExactRequestView agentId={agent.id} ready={panel?.hasRequest ?? false} turnKey={`${agent.currentSessionId}:${ctx?.lastTurnAt ?? 0}`} />
      <Scope agentId={agent.id} panel={panel} base={ctx} onChange={(p) => { setPanel(p); api.context(agent.id).then(setCtx).catch(() => {}) }} onError={setErr} />
    </>
  )
}

const tok = (n: number) => formatTokens(n)

const pct = (n: number) => `${Math.round(n * 100) / 100}%`

/** The window as a tile map. Replaces the stacked bar; the source rows stay below it. */
export function ContextMeter({ ctx, selected, onSelect, block }: {
  ctx: ContextResponse | null
  selected?: string
  onSelect?(t: MapTile): void
  block?: ContextBlock | null
}) {
  if (!ctx) return <section className="pane-section"><h3 className="pane-title">Context window</h3><Skeleton lines={4} /></section>
  if (!ctx.sources) return <section className="pane-section"><h3 className="pane-title">Context window</h3><EmptyState title="The server did not send a breakdown" /></section>
  const tiles = contextTiles(ctx)
  const open = new Set(tiles.find((t) => t.id === selected)?.rows ?? [])
  const cache = cachedShare(ctx.sources)
  return (
    <section className="pane-section">
      <h3 className="pane-title">Context window</h3>
      <p className="tnum cm-head">{windowUsed(ctx.used, ctx.window)}</p>
      <p className="hint tnum">{ctx.model} · {tok(ctx.used)} used</p>
      <div className="cm-map" role="group" aria-label="Context window">
        {tiles.map((t) => {
          const style = { left: pct(t.x), top: pct(t.y), width: pct(t.w), height: pct(t.h) }
          const card = (
            <span className="cm-card" role="tooltip">
              <span>{t.label}</span>
              <span className="tnum">{tok(t.tokens)}</span>
              <span className="tnum">cached {tok(t.cachedTokens)}</span>
            </span>
          )
          const mark = t.tokens > 0 && t.cachedTokens > 0 ? <span className="cm-cache" style={{ width: pct(Math.min(100, (t.cachedTokens / t.tokens) * 100)) }} /> : null
          if (t.kind === 'free') return <div key={t.id} className="cm-tile k-free" style={style}>{card}</div>
          return (
            <button key={t.id} type="button" className={`cm-tile k-${t.kind}${selected === t.id ? ' on' : ''}`} style={style}
              data-row={t.rows[0] ? rowId(t.rows[0]) : undefined} data-block={t.blockId} aria-pressed={selected === t.id} onClick={() => onSelect?.(t)}>
              <span className="cm-label">{t.label}</span>
              {mark}{card}
            </button>
          )
        })}
      </div>
      {ctx.compaction && <p className="hint tnum">Summarized {ctx.compaction.turns} turns: {tok(ctx.compaction.before)} {'->'} {tok(ctx.compaction.after)}</p>}
      {block && (
        <div className="cm-branch">
          <p className="hint tnum">{block.id} · {block.range}</p>
          <p className="cp-preview">{block.summary}</p>
          {block.children.map((c) => <p key={c.id} className="hint">{c.id}: {c.summary}</p>)}
          {block.text ? <p className="cp-preview">{block.text}</p> : null}
        </div>
      )}
      <ul className="cp-legend">
        {ctx.sources.filter((s) => s.tokens > 0).map((s) => (
          <li key={s.id} id={rowId(s.id)} data-selected={open.has(s.id) ? 'true' : undefined} className={open.has(s.id) ? 'cp-on' : undefined}>
            <span className={`cp-dot g-${s.group} k-${s.kind}`} aria-hidden="true" />
            <span className="grow truncate" title={s.label}>{s.label}</span>
            <span className="tnum">{tok(s.tokens)}</span>
            <span className={`cp-cache ${s.cachedTokens >= s.tokens ? 'yes' : s.cachedTokens > 0 ? 'part' : ''}`} title={ctx.breakpoints?.includes(s.id) ? 'Cache breakpoint after this block' : undefined}>
              {s.cachedTokens >= s.tokens ? 'cached' : s.cachedTokens > 0 ? 'partly' : 'new'}{ctx.breakpoints?.includes(s.id) ? ' ⟂' : ''}
            </span>
          </li>
        ))}
        <li><span className="cp-dot g-free" aria-hidden="true" /><span className="grow">Free space</span><span className="tnum">{tok(ctx.free ?? 0)}</span><span /></li>
      </ul>
      <p className="hint tnum">
        Cached prefix: {tok(cache.cached)} of {tok(cache.total)} ({cache.pct}%).
        {ctx.lastTurn ? ` Last request read ${tok(ctx.lastTurn.cacheRead)} and wrote ${tok(ctx.lastTurn.cacheWrite)} to the cache; ${tok(ctx.lastTurn.input)} input, ${tok(ctx.lastTurn.output)} output.` : ' No request yet in this chat.'}
        {ctx.deferredTools ? ` ${ctx.deferredTools} more tools wait behind tool search (not counted).` : ''} Sizes are estimates (about 4 characters a token); ⟂ marks a cache breakpoint.
      </p>
    </section>
  )
}

function Manifest({ panel, open }: { panel: CtxPanelResponse | null; open(i: CtxPanelResponse['manifest'][number]): void }) {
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
                  <button className="pane-row" onClick={() => open(i)} title={`Open ${i.kind}`}>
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

function Preview({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <section className="pane-section">
      <h3 className="pane-title">Last reply</h3>
      <p className="cp-preview">{text.length > 400 ? `${text.slice(0, 400)}…` : text}</p>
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
      {/* Compaction is automatic (Anthropic server-side); there is no manual trigger to offer. */}
      <p className="hint">Old tool results are cleared and long chats are compacted automatically; there is nothing to compact by hand.</p>
    </section>
  )
}
