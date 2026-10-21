import { DEFAULT_PROACTIVITY, type Proactivity, type ResolvedContext } from '@grokbot/protocol'
import type { CapabilitySlot } from '@grokbot/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { confirmText, defaultLabel, labelOf, optionDisabled, optionLabel, visibleSlots } from '../lib/capabilities'
import { useApp } from '../context'
import { intervalLabel, isValidHHMM } from '../lib/format'
import { Avatar, Field, Modal, Switch } from '../ui'
import { ModelField } from './ModelSelect'
import { overrideOf } from '../lib/context'
import { ContextFields, ContextPreview, resolvedGlobal } from '../pages/SettingsContext'

const INTERVALS = [30, 60, 120, 240, 480, 720, 1440]
const MIN_INTERVAL = 30

/** Tweaker mode: per-Bot engine overrides, saved as soon as they change (the server validates). */
function BotEngines({ agentId, current, onSaved }: { agentId: string; current: Record<string, string>; onSaved(): Promise<void> | void }) {
  const [slots, setSlots] = useState<CapabilitySlot[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mine, setMine] = useState(current)
  const load = () => { if (!slots) api.capabilities().then(setSlots).catch((e) => setErr(errText(e))) }
  const set = async (s: CapabilitySlot, v: string) => {
    setErr(null)
    const warn = confirmText(s.id, labelOf(s, mine[s.id] ?? s.global) ?? '', labelOf(s, v || s.global) ?? '')
    if (warn && !window.confirm(warn)) return
    try { await api.setCapability(s.id, v || null, agentId); setMine((m) => { const n = { ...m }; if (v) n[s.id] = v; else delete n[s.id]; return n }); await onSaved() } catch (e) { setErr(errText(e)) }
  }
  return (
    <details className="card" onToggle={load}>
      <summary><strong>Engines</strong></summary>
      <div className="stack gap">
        {!slots && !err && <span className="hint">Loading…</span>}
        {err && <span className="hint" role="alert">{err}</span>}
        {slots && visibleSlots(slots).filter((s) => !s.appWide).map((s) => (
          <Field key={s.id} label={s.label}>{(id) => (
            <select id={id} value={mine[s.id] ?? ''} onChange={(e) => set(s, e.target.value)}>
              <option value="">{defaultLabel(s)}</option>
              {s.providers.map((p) => <option key={p.id} value={p.id} disabled={optionDisabled(p) && p.id !== mine[s.id]}>{optionLabel(p)}</option>)}
            </select>
          )}</Field>
        ))}
      </div>
    </details>
  )
}

export function BotEditor() {
  const { editor, setEditor, agents, advancedMode, refreshAgents, select, removeAgent, settings } = useApp()
  const existing = editor?.agent
  const isRoom = editor?.mode === 'room'
  const initialPro: Proactivity = existing?.proactivity ?? DEFAULT_PROACTIVITY
  const [tab, setTab] = useState<'general' | 'proactivity' | 'context'>('general')
  const [name, setName] = useState(existing?.name ?? '')
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [model, setModel] = useState(existing?.model ?? '')
  const [members, setMembers] = useState<string[]>(existing?.memberAgentIds ?? [])
  const [hbOn, setHbOn] = useState(initialPro.heartbeat.enabled)
  const [hbMin, setHbMin] = useState(initialPro.heartbeat.everyMinutes)
  const [ahOn, setAhOn] = useState(initialPro.activeHours !== null)
  const [ahStart, setAhStart] = useState(initialPro.activeHours?.start ?? DEFAULT_PROACTIVITY.activeHours!.start)
  const [ahEnd, setAhEnd] = useState(initialPro.activeHours?.end ?? DEFAULT_PROACTIVITY.activeHours!.end)
  const [dgOn, setDgOn] = useState(initialPro.digestTime !== null)
  const [dgTime, setDgTime] = useState(initialPro.digestTime ?? DEFAULT_PROACTIVITY.digestTime!)
  const global = resolvedGlobal(settings)
  const [ctxOn, setCtxOn] = useState(Object.keys(existing?.context ?? {}).length > 0)
  const [ctxVal, setCtxVal] = useState<ResolvedContext>({ ...global, ...existing?.context })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (!editor) return null
  const close = () => setEditor(null)
  const candidates = agents.filter((a) => a.kind === 'bot')
  const intervals = INTERVALS.includes(hbMin) ? INTERVALS : [...INTERVALS, hbMin].sort((a, b) => a - b)

  const pro: Proactivity = {
    heartbeat: { enabled: hbOn, everyMinutes: hbMin },
    activeHours: ahOn ? { start: ahStart, end: ahEnd } : null,
    digestTime: dgOn ? dgTime : null,
  }
  const ctxOverride = ctxOn ? overrideOf(ctxVal, global) : {}
  const ctxChanged = JSON.stringify(ctxOverride) !== JSON.stringify(existing?.context ?? {})
  const proChanged = JSON.stringify(pro) !== JSON.stringify(initialPro)
  const proError = (): string | null => {
    if (!(hbMin >= MIN_INTERVAL)) return `Heartbeat interval must be at least ${MIN_INTERVAL} minutes`
    if (ahOn && !(isValidHHMM(ahStart) && isValidHHMM(ahEnd))) return 'Enter valid active hours'
    if (dgOn && !isValidHHMM(dgTime)) return 'Enter a valid digest time'
    return null
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (isRoom && members.length < 1) { setTab('general'); setErr('Pick at least one member'); return }
    const pe = isRoom ? null : proError()
    if (pe) { setTab('proactivity'); setErr(pe); return }
    setBusy(true)
    setErr(null)
    try {
      const input = {
        name: name.trim(), instructions, model,
        ...(isRoom ? { kind: 'room' as const, memberAgentIds: members } : {}),
      }
      let saved
      if (existing) saved = await api.updateAgent(existing.id, { ...input, ...(!isRoom && proChanged ? { proactivity: pro } : {}), ...(!isRoom && advancedMode && ctxChanged ? { context: ctxOverride } : {}) })
      else {
        saved = await api.createAgent({ kind: editor.mode, ...input, ...(editor.sectionId ? { sectionId: editor.sectionId } : {}) })
        if (!isRoom && proChanged) {
          try { await api.updateAgent(saved.id, { proactivity: pro }) } catch (e3) { setErr(`Bot created, but proactivity was not saved: ${errText(e3)}`) }
        }
      }
      await refreshAgents()
      close()
      if (!existing) select(saved.id)
    } catch (e2) {
      setErr(errText(e2))
      setBusy(false)
    }
  }

  const del = async () => {
    if (!existing || !confirm(`Delete ${existing.name}? Its transcript will be removed.`)) return
    try {
      await api.deleteAgent(existing.id)
      removeAgent(existing.id)
      await refreshAgents()
      close()
    } catch (e) {
      setErr(errText(e))
    }
  }

  const title = `${existing ? 'Edit' : 'New'} ${isRoom ? 'group chat' : 'Bot'}`
  return (
    <Modal
      title={title}
      onClose={close}
      footer={
        <>
          {existing && !existing.isMain && <button type="button" className="btn danger" onClick={del}>Delete</button>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" form="bot-editor" className="btn primary" disabled={busy || !name.trim()} aria-busy={busy}>{existing ? 'Save' : 'Create'}</button>
        </>
      }
    >
      <form id="bot-editor" className="stack gap-4" onSubmit={submit}>
        {!isRoom && (
          <div className="tabs" role="tablist">
            {(['general', 'proactivity', ...(advancedMode && existing ? (['context'] as const) : [])] as const).map((t) => (
              <button key={t} type="button" role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                {t === 'general' ? 'General' : t === 'proactivity' ? 'Proactivity' : 'Context'}
              </button>
            ))}
          </div>
        )}

        {(tab === 'general' || isRoom) && (
          <>
            <div className="editor-id">
              {existing && <Avatar agent={existing} size="xl" />}
              <Field label="Name">{(id) => <input id={id} required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            </div>
            {isRoom ? (
              <fieldset>
                <legend>Members</legend>
                {candidates.length === 0 && <span className="hint">No Bots</span>}
                {candidates.map((a) => (
                  <label key={a.id} className="check">
                    <input
                      type="checkbox"
                      checked={members.includes(a.id)}
                      onChange={(e) => setMembers((m) => (e.target.checked ? [...m, a.id] : m.filter((x) => x !== a.id)))}
                    />
                    <Avatar agent={a} size="sm" /> {a.name}
                  </label>
                ))}
              </fieldset>
            ) : (
              <>
                <Field label="Instructions">
                  {(id) => <textarea id={id} rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
                </Field>
                {advancedMode && <Field label="Model">{(id) => <ModelField id={id} value={model} none="Use default" onChange={setModel} />}</Field>}
                {advancedMode && existing && <BotEngines agentId={existing.id} current={existing.capabilities ?? {}} onSaved={refreshAgents} />}
              </>
            )}
          </>
        )}

        {tab === 'proactivity' && !isRoom && (
          <>
            <div className="pro-row">
              <div className="grow item-title">Heartbeat</div>
              <Switch checked={hbOn} onChange={setHbOn} label="Heartbeat" />
            </div>
            {hbOn && (
              <Field label="How often" error={hbMin < MIN_INTERVAL ? `At least ${MIN_INTERVAL} minutes` : undefined}>
                {(id) => (
                  <select id={id} value={hbMin} onChange={(e) => setHbMin(Number(e.target.value))}>
                    {intervals.map((m) => <option key={m} value={m} disabled={m < MIN_INTERVAL}>{intervalLabel(m)}</option>)}
                  </select>
                )}
              </Field>
            )}
            <div className="pro-row">
              <div className="grow item-title">Active hours</div>
              <Switch checked={ahOn} onChange={setAhOn} label="Active hours" />
            </div>
            {ahOn && (
              <div className="row gap-3">
                <Field label="From">{(id) => <input id={id} type="time" value={ahStart} aria-invalid={!isValidHHMM(ahStart)} onChange={(e) => setAhStart(e.target.value)} />}</Field>
                <Field label="Until">{(id) => <input id={id} type="time" value={ahEnd} aria-invalid={!isValidHHMM(ahEnd)} onChange={(e) => setAhEnd(e.target.value)} />}</Field>
              </div>
            )}
            <div className="pro-row">
              <div className="grow item-title">Daily digest</div>
              <Switch checked={dgOn} onChange={setDgOn} label="Daily digest" />
            </div>
            {dgOn && <Field label="Digest time">{(id) => <input id={id} type="time" value={dgTime} aria-invalid={!isValidHHMM(dgTime)} onChange={(e) => setDgTime(e.target.value)} />}</Field>}
          </>
        )}

        {tab === 'context' && !isRoom && existing && (
          <>
            <div className="pro-row">
              <div className="grow stack">
                <span className="item-title">Custom context for this Bot</span>
                <span className="hint">Off: follows Settings › Context.</span>
              </div>
              <Switch checked={ctxOn} onChange={(v) => { setCtxOn(v); if (!v) setCtxVal(global) }} label="Custom context for this Bot" />
            </div>
            {ctxOn && <ContextFields value={ctxVal} onChange={setCtxVal} />}
            <ContextPreview agentId={existing.id} value={ctxOn ? ctxVal : global} />
          </>
        )}

        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}
