import { CONTEXT_PRESETS, TOOL_SEARCH_MODES, type ContextPresetId, type ContextResponse, type ResolvedContext, type Settings, type ToolSearchMode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { choicesFor, FIELDS, PRESET_LABELS, presetOf, TOOL_SEARCH_LABELS } from '../lib/context'
import { Field, Segmented, Switch } from '../ui'
import { Sec, type Save } from './common'

/** The global values as one object (the server keeps three of them under `loop`). */
export const resolvedGlobal = (s: Settings): ResolvedContext => ({ ...s.context, toolSearch: s.loop.toolSearch, spillChars: s.loop.spillChars, compaction: s.loop.compaction })
const toPatch = (s: Settings, v: ResolvedContext): Partial<Settings> => {
  const { toolSearch, spillChars, compaction, ...context } = v
  return { context, loop: { ...s.loop, toolSearch, spillChars, compaction } }
}

/** Preset buttons and every Context field as a select. Shared by the global page and the Bot editor. */
export function ContextFields({ value, onChange }: { value: ResolvedContext; onChange(v: ResolvedContext): void }) {
  const preset = presetOf(value)
  return (
    <>
      <div className="stack gap">
        <span className="item-title">Preset</span>
        <div className="row gap">
          <Segmented<ContextPresetId | 'custom'>
            label="Context preset" value={preset} onChange={(p) => p !== 'custom' && onChange({ ...CONTEXT_PRESETS[p], contextIndex: value.contextIndex, retrieveExcerpts: value.retrieveExcerpts })}
            options={(Object.keys(PRESET_LABELS) as ContextPresetId[]).map((p) => ({ value: p, label: PRESET_LABELS[p] }))}
          />
          {preset === 'custom' && <span className="badge">Custom</span>}
        </div>
        <span className="hint">Lean keeps prompts small and cheap. Balanced is the built-in behaviour. Generous remembers more and costs more per turn.</span>
      </div>
      {FIELDS.map((f) => (
        <Field key={f.key} label={f.label}>
          {(id) => (
            <>
              <select id={id} value={value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: Number(e.target.value) })}>
                {choicesFor(f, value[f.key]).map((c) => <option key={c} value={c}>{f.fmt(c)}</option>)}
              </select>
              <span className="hint">{f.hint}</span>
            </>
          )}
        </Field>
      ))}
      <Field label="Tool search">
        {(id) => (
          <>
            <select id={id} value={value.toolSearch} onChange={(e) => onChange({ ...value, toolSearch: e.target.value as ToolSearchMode })}>
              {TOOL_SEARCH_MODES.map((m) => <option key={m} value={m}>{TOOL_SEARCH_LABELS[m]}</option>)}
            </select>
            <span className="hint">With many tools, only the common ones are sent and the Bot searches for the rest. Automatic picks the right kind for the model.</span>
          </>
        )}
      </Field>
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Compaction</span>
          <span className="hint">Anthropic only. Summarise a very long conversation instead of failing.</span>
        </div>
        <Switch checked={value.compaction} label="Compaction" onChange={(v) => onChange({ ...value, compaction: v })} />
      </div>
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Context index</span>
          <span className="hint">Files, canvases, documents, skills, past conversations and stored tool outputs become a short index (one line each, about 2k tokens at most) instead of being pasted in. The Bot opens what it needs. Memory and persona stay in the prompt.</span>
        </div>
        <Switch checked={value.contextIndex} label="Context index" onChange={(v) => onChange({ ...value, contextIndex: v })} />
      </div>
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Quote relevant file passages in each message</span>
          <span className="hint">Passages from your files, notes and meetings that match the message are added to the prompt with numbered sources.</span>
        </div>
        <Switch checked={value.retrieveExcerpts} label="Quote relevant file passages" onChange={(v) => onChange({ ...value, retrieveExcerpts: v })} />
      </div>
    </>
  )
}

/** What the prompt weighs under these (unsaved) values, from the server's own breakdown. */
export function ContextPreview({ agentId, value }: { agentId: string; value: ResolvedContext }) {
  const [data, setData] = useState<ContextResponse | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const key = JSON.stringify(value)
  useEffect(() => {
    let off = false
    const t = setTimeout(() => {
      api.previewContext(agentId, JSON.parse(key) as ResolvedContext).then((r) => { if (!off) { setData(r); setErr(null) } }).catch((e) => !off && setErr(errText(e)))
    }, 250)
    return () => { off = true; clearTimeout(t) }
  }, [agentId, key])
  const rows = data?.breakdown.filter((b) => b.label !== 'Conversation') ?? []
  const total = rows.reduce((n, r) => n + r.tokens, 0)
  return (
    <div className="card stack gap" role="group" aria-label="Prompt size preview">
      <div className="row gap"><strong className="grow">Prompt size</strong><span className="tnum">{data ? `~${total.toLocaleString()} tokens` : '…'}</span></div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {rows.map((r) => (
        <div key={r.label} className="stack">
          <div className="row gap"><span className="grow">{r.label}</span><span className="tnum muted">{r.tokens.toLocaleString()}</span></div>
          <div className="progress" role="progressbar" aria-label={r.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? Math.round((r.tokens / total) * 100) : 0}>
            <div className="progress-bar" style={{ width: `${total ? (r.tokens / total) * 100 : 0}%` }} />
          </div>
        </div>
      ))}
      <span className="hint">Before the conversation itself, in estimated tokens. Spill size, clearing and compaction act later, as a conversation grows.</span>
    </div>
  )
}

/** Dev mode › Context: how much memory, files and tools go into every prompt, with a live size preview. */
export function ContextPage({ save }: { save: Save }) {
  const { settings, agents, refreshAgents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [botId, setBotId] = useState(bots.find((a) => a.isMain)?.id ?? bots[0]?.id ?? '')
  const [err, setErr] = useState<string | null>(null)
  const global = resolvedGlobal(settings)
  const reset = (id: string) => api.updateAgent(id, { context: {} }).then(refreshAgents).catch((e) => setErr(errText(e)))
  return (
    <Sec title="Context">
      <p className="hint">How much goes into every prompt. Bots can override these in their own settings.</p>
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Conversation tree</span>
          <span className="hint">Older messages fold into summaries the Bot writes. The conversation is kept.</span>
        </div>
        <Switch checked={settings.loop.ctxtree} label="Conversation tree" onChange={(v) => save({ loop: { ...settings.loop, ctxtree: v } })} />
      </div>
      <ContextFields value={global} onChange={(v) => save(toPatch(settings, v))} />
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Rerank search results</span>
          <span className="hint">Reorders the top hits with a local model. Skipped when no model is configured.</span>
        </div>
        <Switch checked={settings.rerank === true} label="Rerank search results" onChange={(v) => save({ rerank: v })} />
      </div>
      {bots.length > 0 && (
        <>
          <Field label="Preview for">{(id) => <select id={id} value={botId} onChange={(e) => setBotId(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
          {botId && <ContextPreview agentId={botId} value={global} />}
        </>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
      <div className="stack gap">
        <span className="item-title">Per-Bot overrides</span>
        <table className="table">
          <thead><tr><th>Bot</th><th>Context</th><th /></tr></thead>
          <tbody>
            {bots.map((a) => {
              const n = Object.keys(a.context ?? {}).length
              return (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td>{n ? `${n} custom setting${n === 1 ? '' : 's'}` : 'Uses the settings above'}</td>
                  <td>{n > 0 && <button className="btn sm ghost" onClick={() => reset(a.id)}>Reset</button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Sec>
  )
}


