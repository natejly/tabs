import { CONTEXT_PRESETS, TOOL_SEARCH_MODES, type ContextPresetId, type ContextResponse, type ResolvedContext, type Settings, type ToolSearchMode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { choicesFor, FIELDS, PRESET_LABELS, presetOf, TOOL_SEARCH_LABELS } from '../lib/context'
import { Field, Segmented, Switch } from '../ui'
import { SettingRow } from './settingRow'
import { Sec, type Save } from './common'

/** The global values as one object (the server keeps three of them under `loop`). */
export const resolvedGlobal = (s: Settings): ResolvedContext => ({ ...s.context, toolSearch: s.loop.toolSearch, spillChars: s.loop.spillChars, compaction: s.loop.compaction })
export const toPatch = (s: Settings, v: ResolvedContext): Partial<Settings> => {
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
        <span className="hint">Lean costs less and Generous remembers more.</span>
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
            <span className="hint">With many tools, the Bot looks up the rest instead of sending them all.</span>
          </>
        )}
      </Field>
      <SettingRow label="Compaction" desc="A very long chat is shortened instead of failing.">
        <Switch checked={value.compaction} label="Compaction" onChange={(v) => onChange({ ...value, compaction: v })} />
      </SettingRow>
      <SettingRow label="Context index" desc="Files and notes stay out of the prompt until the Bot opens them.">
        <Switch checked={value.contextIndex} label="Context index" onChange={(v) => onChange({ ...value, contextIndex: v })} />
      </SettingRow>
      <SettingRow label="Quote relevant passages" desc="Matching notes are added to the message, with sources.">
        <Switch checked={value.retrieveExcerpts} label="Quote relevant file passages" onChange={(v) => onChange({ ...value, retrieveExcerpts: v })} />
      </SettingRow>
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
      <span className="hint">Estimated tokens before the conversation itself.</span>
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
      <SettingRow label="Conversation tree" desc="Older messages fold into summaries the Bot writes. On by default for non-Anthropic models; set it here to override.">
        <Switch checked={settings.loop.ctxtree ?? false} label="Conversation tree" onChange={(v) => save({ loop: { ...settings.loop, ctxtree: v } })} />
      </SettingRow>
      <ContextFields value={global} onChange={(v) => save(toPatch(settings, v))} />
      <SettingRow label="Rerank search results" desc="Reorders the top hits with a local model when one is configured.">
        <Switch checked={settings.rerank === true} label="Rerank search results" onChange={(v) => save({ rerank: v })} />
      </SettingRow>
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


