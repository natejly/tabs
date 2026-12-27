import { CONTEXT_PRESETS, TOOL_SEARCH_MODES, type ContextPresetId, type ContextResponse, type ResolvedContext, type Settings, type ToolSearchMode } from '@boathouse/protocol'
import { useEffect, useState, type CSSProperties } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { choicesFor, FIELDS, PRESET_LABELS, presetOf, TOOL_SEARCH_LABELS } from '../lib/context'
import { Field, Segmented, Select, Switch, Button } from '../ui'
import { SchemaSettings } from '../plugins/SchemaSettings'
import { SettingRow } from './settingRow'
import { Sec, type Save } from './common'
import { t, tn, localeTag } from '../../../shared/i18n'

/** The global values as one object (the server keeps three of them under `loop`). */
export const resolvedGlobal = (s: Settings): ResolvedContext => ({ ...s.context, toolSearch: s.loop.toolSearch, spillChars: s.loop.spillChars, compaction: s.loop.compaction })
export const toPatch = (s: Settings, v: ResolvedContext): Partial<Settings> => {
  const { toolSearch, spillChars, compaction, ...context } = v
  return { context, loop: { ...s.loop, toolSearch, spillChars, compaction } }
}

/** Preset buttons and every Context field as a select. Shared by the global page and the Bot editor. */
export function ContextFields({ value, onChange, tagged }: { value: ResolvedContext; onChange(v: ResolvedContext): void; /** Mark the rows with registry ids: only the Settings page does, the Bot editor shows the same fields again. */ tagged?: boolean }) {
  const preset = presetOf(value)
  const tag = (id: string) => (tagged ? id : undefined)
  return (
    <>
      <div className="stack gap" data-setting={tag('context.preset')}>
        <span className="item-title">{t('Preset')}</span>
        <div className="row gap">
          <Segmented<ContextPresetId | 'custom'>
            label={t('Context preset')} value={preset} onChange={(p) => p !== 'custom' && onChange({ ...CONTEXT_PRESETS[p], contextIndex: value.contextIndex, retrieveExcerpts: value.retrieveExcerpts })}
            options={(Object.keys(PRESET_LABELS) as ContextPresetId[]).map((p) => ({ value: p, label: PRESET_LABELS[p] }))}
          />
          {preset === 'custom' && <span className="badge">{t('Custom')}</span>}
        </div>
        <span className="hint">{t('Lean costs less and Generous remembers more.')}</span>
      </div>
      {FIELDS.map((f) => (
        <Field key={f.key} setting={tag(`context.field.${f.key}`)} label={f.label}>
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
      <Field setting={tag('context.tool-search')} label={t('Tool search')}>
        {(id) => (
          <>
            <select id={id} value={value.toolSearch} onChange={(e) => onChange({ ...value, toolSearch: e.target.value as ToolSearchMode })}>
              {TOOL_SEARCH_MODES.map((m) => <option key={m} value={m}>{TOOL_SEARCH_LABELS[m]}</option>)}
            </select>
            <span className="hint">{t('With many tools, the Bot looks up the rest instead of sending them all.')}</span>
          </>
        )}
      </Field>
      <SettingRow setting={tag('context.compaction')} label={t('Compaction')} desc={t('A very long chat is shortened instead of failing.')}>
        <Switch checked={value.compaction} label={t('Compaction')} onChange={(v) => onChange({ ...value, compaction: v })} />
      </SettingRow>
      <SettingRow setting={tag('context.index')} label={t('Context index')} desc={t('Files and notes stay out of the prompt until the Bot opens them.')}>
        <Switch checked={value.contextIndex} label={t('Context index')} onChange={(v) => onChange({ ...value, contextIndex: v })} />
      </SettingRow>
      <SettingRow setting={tag('context.excerpts')} label={t('Quote relevant passages')} desc={t('Matching notes are added to the message, with sources.')}>
        <Switch checked={value.retrieveExcerpts} label={t('Quote relevant file passages')} onChange={(v) => onChange({ ...value, retrieveExcerpts: v })} />
      </SettingRow>
    </>
  )
}

/** What the prompt weighs under these (unsaved) values, from the server's own breakdown. */
export function ContextPreview({ agentId, value, tagged }: { agentId: string; value: ResolvedContext; tagged?: boolean }) {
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
    <div className="card stack gap" role="group" aria-label={t('Prompt size preview')} data-setting={tagged ? 'context.preview' : undefined}>
      <div className="row gap"><strong className="grow">{t('Prompt size')}</strong><span className="tnum">{data ? `~${total.toLocaleString(localeTag())} tokens` : '…'}</span></div>
      {err && <div className="error-text" role="alert">{err}</div>}
      {rows.map((r) => (
        <div key={r.label} className="stack">
          <div className="row gap"><span className="grow">{r.label}</span><span className="tnum muted">{r.tokens.toLocaleString(localeTag())}</span></div>
          <div className="progress" role="progressbar" aria-label={r.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? Math.round((r.tokens / total) * 100) : 0}>
            <div className="progress-bar" style={{ '--p': total ? r.tokens / total : 0 } as CSSProperties} />
          </div>
        </div>
      ))}
      <span className="hint">{t('Estimated tokens before the conversation itself.')}</span>
    </div>
  )
}

/** Dev mode › Context: how much memory, files and tools go into every prompt, with a live size preview. */
export function ContextPage({ save }: { save: Save }) {
  const { settings, agents, refreshAgents, setEditor } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const own = bots.filter((a) => Object.keys(a.context ?? {}).length > 0), rest = bots.filter((a) => !own.includes(a))
  const [botId, setBotId] = useState(bots.find((a) => a.isMain)?.id ?? bots[0]?.id ?? '')
  const [err, setErr] = useState<string | null>(null)
  const global = resolvedGlobal(settings)
  const treeDefault = !/^anthropic:|^[^:]*$/.test(settings.model) // unset: on unless the main model is Anthropic's (server plugins/ctxtree/tree.ts enabled())
  const reset = (id: string) => api.updateAgent(id, { context: {} }).then(refreshAgents).catch((e) => setErr(errText(e)))
  return (
    <Sec title={t('Context')}>
      <SettingRow setting="context.tree" label={t('Conversation tree')} desc={t('Summarize older messages. On by default for non-Claude models.')}>
        <Switch checked={settings.loop.ctxtree ?? treeDefault} label={t('Conversation tree')} onChange={(v) => save({ loop: { ...settings.loop, ctxtree: v } })} />
      </SettingRow>
      <ContextFields tagged value={global} onChange={(v) => save(toPatch(settings, v))} />
      <SchemaSettings id="retrieval" save={save} setting="context.retrieval" />
      {bots.length > 0 && (
        <>
          <Field setting="context.preview-for" label={t('Preview for')}>{(id) => <select id={id} value={botId} onChange={(e) => setBotId(e.target.value)}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
          {botId && <ContextPreview tagged agentId={botId} value={global} />}
        </>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="context.overrides" label={t('Per-Bot overrides')} desc={own.length ? t('Every other Bot uses the settings above.') : t('Every Bot uses the settings above.')}>
        {rest.length > 0 && <Select label={t('Add a Bot')} placeholder={t('Add a Bot')} value="" options={rest.map((a) => ({ value: a.id, label: a.name }))} onChange={(id) => setEditor({ agent: rest.find((a) => a.id === id)!, tab: 'context' })} />}
      </SettingRow>
      {own.map((a) => (
        <SettingRow key={a.id} label={a.name} desc={tn(Object.keys(a.context!).length, '{n} custom setting', '{n} custom settings')}>
          <Button onClick={() => reset(a.id)} variant="ghost" size="sm" aria-label={t('Reset {name}', { name: a.name })}>{t('Reset')}</Button>
        </SettingRow>
      ))}
    </Sec>
  )
}


