import { DEFAULT_MODEL, DEFAULT_PROACTIVITY, type Proactivity } from '@grokbot/protocol'
import { useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { formatActiveHours, formatRelative, formatTime12, intervalLabel, isValidHHMM } from '../lib/format'
import { Avatar, Field, Modal, Switch } from '../ui'

const SWATCHES = ['#2f6feb', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#64748b']
const INTERVALS = [30, 60, 120, 240, 480, 720, 1440]
const MIN_INTERVAL = 30

export function BotEditor() {
  const { editor, setEditor, agents, settings, refreshAgents, select, removeAgent } = useApp()
  const existing = editor?.agent
  const isRoom = editor?.mode === 'room'
  const initialPro: Proactivity = existing?.proactivity ?? DEFAULT_PROACTIVITY
  const [tab, setTab] = useState<'general' | 'proactivity'>('general')
  const [name, setName] = useState(existing?.name ?? '')
  const [emoji, setEmoji] = useState(existing?.emoji ?? (isRoom ? '💬' : '🤖'))
  const [color, setColor] = useState(existing?.color ?? SWATCHES[0])
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [model, setModel] = useState(existing?.model ?? settings.model ?? DEFAULT_MODEL)
  const [members, setMembers] = useState<string[]>(existing?.memberAgentIds ?? [])
  const [hbOn, setHbOn] = useState(initialPro.heartbeat.enabled)
  const [hbMin, setHbMin] = useState(initialPro.heartbeat.everyMinutes)
  const [ahOn, setAhOn] = useState(initialPro.activeHours !== null)
  const [ahStart, setAhStart] = useState(initialPro.activeHours?.start ?? DEFAULT_PROACTIVITY.activeHours!.start)
  const [ahEnd, setAhEnd] = useState(initialPro.activeHours?.end ?? DEFAULT_PROACTIVITY.activeHours!.end)
  const [dgOn, setDgOn] = useState(initialPro.digestTime !== null)
  const [dgTime, setDgTime] = useState(initialPro.digestTime ?? DEFAULT_PROACTIVITY.digestTime!)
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
        name: name.trim(), emoji, color, instructions, model,
        ...(isRoom ? { kind: 'room' as const, memberAgentIds: members } : {}),
      }
      let saved
      if (existing) saved = await api.updateAgent(existing.id, { ...input, ...(!isRoom && proChanged ? { proactivity: pro } : {}) })
      else {
        saved = await api.createAgent({ kind: editor.mode, ...input })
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
            {(['general', 'proactivity'] as const).map((t) => (
              <button key={t} type="button" role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                {t === 'general' ? 'General' : 'Proactivity'}
              </button>
            ))}
          </div>
        )}

        {(tab === 'general' || isRoom) && (
          <>
            <div className="editor-id">
              <Avatar agent={{ emoji, color }} size="lg" ring={false} />
              <Field label="Name">{(id) => <input id={id} required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
              <Field label="Emoji">{(id) => <input id={id} className="narrow" value={emoji} maxLength={8} onChange={(e) => setEmoji(e.target.value)} />}</Field>
            </div>
            <div className="field">
              <span className="label">Color</span>
              <div className="swatches" role="radiogroup" aria-label="Color">
                {SWATCHES.map((c) => (
                  <button
                    key={c} type="button" role="radio" aria-checked={color.toLowerCase() === c} aria-label={c}
                    className="swatch" style={{ background: c }} onClick={() => setColor(c)}
                  />
                ))}
                <input type="color" aria-label="Custom color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#2f6feb'} onChange={(e) => setColor(e.target.value)} />
              </div>
            </div>
            {isRoom ? (
              <fieldset>
                <legend>Members</legend>
                {candidates.length === 0 && <span className="hint">Create a Bot first.</span>}
                {candidates.map((a) => (
                  <label key={a.id} className="check">
                    <input
                      type="checkbox"
                      checked={members.includes(a.id)}
                      onChange={(e) => setMembers((m) => (e.target.checked ? [...m, a.id] : m.filter((x) => x !== a.id)))}
                    />
                    <Avatar agent={a} size="sm" ring={false} /> {a.name}
                  </label>
                ))}
              </fieldset>
            ) : (
              <>
                <Field label="Instructions" hint="How this Bot should behave. It sees these in every conversation.">
                  {(id) => <textarea id={id} rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
                </Field>
                <Field label="Model">{(id) => <input id={id} value={model} onChange={(e) => setModel(e.target.value)} />}</Field>
              </>
            )}
          </>
        )}

        {tab === 'proactivity' && !isRoom && (
          <>
            <p className="hint">Heartbeat checks in quietly; it only speaks up when something is worth your time.</p>
            <div className="pro-row">
              <div className="grow"><div className="item-title">Heartbeat</div><div className="hint">Look in periodically, read-only.</div></div>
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
              <div className="grow">
                <div className="item-title">Only act during active hours</div>
                <div className="hint">{formatActiveHours(ahOn ? { start: ahStart, end: ahEnd } : null)} ({settings.timezone})</div>
              </div>
              <Switch checked={ahOn} onChange={setAhOn} label="Only act during active hours" />
            </div>
            {ahOn && (
              <div className="row gap-3">
                <Field label="From">{(id) => <input id={id} type="time" value={ahStart} aria-invalid={!isValidHHMM(ahStart)} onChange={(e) => setAhStart(e.target.value)} />}</Field>
                <Field label="Until">{(id) => <input id={id} type="time" value={ahEnd} aria-invalid={!isValidHHMM(ahEnd)} onChange={(e) => setAhEnd(e.target.value)} />}</Field>
              </div>
            )}
            <div className="pro-row">
              <div className="grow">
                <div className="item-title">Daily digest</div>
                <div className="hint">Messages held outside active hours arrive as one digest{dgOn && isValidHHMM(dgTime) ? ` at ${formatTime12(dgTime)}` : ''}.</div>
              </div>
              <Switch checked={dgOn} onChange={setDgOn} label="Daily digest" />
            </div>
            {dgOn && <Field label="Digest time">{(id) => <input id={id} type="time" value={dgTime} aria-invalid={!isValidHHMM(dgTime)} onChange={(e) => setDgTime(e.target.value)} />}</Field>}
            {existing && (
              <p className="hint">Last heartbeat: {existing.lastHeartbeatAt ? formatRelative(existing.lastHeartbeatAt, Date.now()) : 'never'}</p>
            )}
          </>
        )}

        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}
