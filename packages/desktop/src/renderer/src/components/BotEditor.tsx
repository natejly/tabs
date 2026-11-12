import { AMBITION_LEVELS, ARCHETYPE_CHOICES, archetypeAvatar, archetypeById, AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_LABELS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPE_LABELS, AVATAR_SHAPES, inferArchetype, randomAvatar, BADGES, BLADE_COLORS, BLADE_PATTERN_LABELS, BLADE_PATTERNS, DEFAULT_PROACTIVITY, cleanAvatar, fallbackAvatar, fallbackRole, pickLook, ROLE_MAX, type AmbitionLevel, type BrowserAgent, type CodeRunsOn, type AvatarSpec, type FullAvatar, type BadgeId, type BladePattern, type Proactivity, type ResolvedContext } from '@boathouse/protocol'
import type { CapabilitySlot, Device } from '@boathouse/protocol'
import { useEffect, useState, type FormEvent } from 'react'
import { api, errText, type BotIdSuggestion } from '../api'
import { confirmText, defaultLabel, labelOf, optionDisabled, optionLabel, visibleSlots } from '../lib/capabilities'
import { agentBoxLabel } from '../plugins/devices/devices'
import { roleFields } from '../lib/botIdForm'
import { BOT_TEMPLATES, type BotTemplate } from '../lib/templates'
import { TOOL_CHOICES, applyToolChoices, recommendTools } from '../lib/recommendTools'
import { BladeSwatch } from './BotId'
import { Icon } from './icons'
import { OverlapDialog } from './OverlapDialog'
import { BADGE_ICON } from './RoleBadge'
import { useApp } from '../context'
import { intervalLabel, isValidHHMM } from '../lib/format'
import { Avatar, askConfirm, Field, Modal, Spinner, Switch } from '../ui'
import { ModelField, useProviders } from './ModelSelect'
import { overrideOf } from '../lib/context'
import { ContextFields, ContextPreview, resolvedGlobal } from '../pages/SettingsContext'

/** Who drives the owner's Chrome. OpenAI Decisions needs an OpenAI key; the fallback is used when the key can't reach the Decisions model. */
function BrowserAgentFields({ agent, fallback, onAgent, onFallback }: { agent: BrowserAgent; fallback: string; onAgent(v: BrowserAgent): void; onFallback(v: string): void }) {
  const { list } = useProviders()
  const oa = list?.find((p) => p.id === 'openai')
  const keyed = !!oa?.connected
  const models = keyed ? (oa?.models ?? []) : []
  return (
    <>
      <Field label="Browser agent">{(id) => <><select id={id} value={agent} onChange={(e) => onAgent(e.target.value as BrowserAgent)}><option value="default">OpenAI Ultrafast (default)</option>{agent === 'openai-ultrafast' && <option value="openai-ultrafast">OpenAI Ultrafast</option>}<option value="openai-decisions">OpenAI Decisions (step loop)</option><option value="model">Bot's model</option></select><span className="hint desc">{agent === 'default' && !keyed && list ? "No OpenAI key is set, so the Bot's model drives Chrome for now. Add a key in Settings to use Ultrafast." : "Who drives your Chrome. Ultrafast hands browsing tasks to a fast OpenAI model that picks each step in one quick request, and switches to the slower Decisions step loop if it gets stuck; the owner still approves risky steps."}</span></>}</Field>
      {agent !== 'model' && <Field label="Browser fallback model">{(id) => <><select id={id} value={fallback} onChange={(e) => onFallback(e.target.value)}><option value="">Default</option>{fallback && !models.some((m) => m.id === fallback) && <option value={fallback}>{[...(oa?.models ?? []), ...(oa?.unavailable ?? [])].find((m) => m.id === fallback)?.label ?? fallback} (not connected)</option>}{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select><span className="hint desc">Used when your key can't reach the Decisions model.</span></>}</Field>}
    </>
  )
}

const INTERVALS = [30, 60, 120, 240, 480, 720, 1440]
const MIN_INTERVAL = 30

/** Dev mode: per-Bot engine overrides, saved as soon as they change (the server validates). */
function BotEngines({ agentId, current, onSaved }: { agentId: string; current: Record<string, string>; onSaved(): Promise<void> | void }) {
  const [slots, setSlots] = useState<CapabilitySlot[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mine, setMine] = useState(current)
  const load = () => { if (!slots) api.capabilities().then(setSlots).catch((e) => setErr(errText(e))) }
  const set = async (s: CapabilitySlot, v: string) => {
    setErr(null)
    const warn = confirmText(s.id, labelOf(s, mine[s.id] ?? s.global) ?? '', labelOf(s, v || s.global) ?? '')
    if (warn && !await askConfirm({ title: 'Switch engine?', body: warn })) return
    try { await api.setCapability(s.id, v || null, agentId); setMine((m) => { const n = { ...m }; if (v) n[s.id] = v; else delete n[s.id]; return n }); await onSaved() } catch (e) { setErr(errText(e)) }
  }
  return (
    <details className="card" onToggle={load}>
      <summary><strong>Engines</strong></summary>
      <div className="stack gap">
        {!slots && !err && <Spinner label="Loading engines" />}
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

/** Dev mode: which device this Bot's tools run on; empty = the Settings default. */
function BotAgentBox({ agentId, current, onSaved }: { agentId: string; current: string | null | undefined; onSaved(): Promise<void> | void }) {
  const { settings } = useApp()
  const [devices, setDevices] = useState<Device[]>([])
  const [mine, setMine] = useState(current ?? '')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.devices().then(setDevices).catch((e) => setErr(errText(e))) }, [])
  const set = async (v: string) => {
    setErr(null)
    try { await api.updateAgent(agentId, { agentBox: v || null }); setMine(v); await onSaved() } catch (e) { setErr(errText(e)) }
  }
  return (
    <Field label="Agent box" error={err}>{(id) => (
      <select id={id} value={mine} onChange={(e) => set(e.target.value)}>
        <option value="">Default ({agentBoxLabel(settings, devices)})</option>
        {devices.filter((d) => d.canRunAgents).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select>
    )}</Field>
  )
}

export function BotEditor() {
  const { editor, setEditor, agents, devMode, refreshAgents, select, removeAgent, settings } = useApp()
  const existing = editor?.agent
  const initialPro: Proactivity = existing?.proactivity ?? DEFAULT_PROACTIVITY
  const [tab, setTab] = useState<'general' | 'proactivity' | 'context'>(editor?.tab ?? 'general')
  const [name, setName] = useState(existing?.name ?? '')
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [model, setModel] = useState(existing?.model ?? '')
  const [ambition, setAmbition] = useState<AmbitionLevel>(existing?.ambition ?? 'high')
  const [browserAgent, setBrowserAgent] = useState<BrowserAgent>(existing?.browserAgent ?? 'default')
  const [browserFallback, setBrowserFallback] = useState(existing?.browserFallbackModel ?? '')
  const [codeRunsOn, setCodeRunsOn] = useState<CodeRunsOn>(existing?.codeRunsOn ?? 'mac')
  const [hbOn, setHbOn] = useState(initialPro.heartbeat.enabled)
  const [hbGate, setHbGate] = useState(!!initialPro.heartbeat.decisionsGate)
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
  // New Bots: recommended tools, pre-checked for review. Recomputed from the text until the user touches one.
  const [tools, setTools] = useState<string[] | null>(null)
  const [tplTools, setTplTools] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  // Identity: look, role line, badge. New Bots start from the least-used look.
  const [step, setStep] = useState<'describe' | 'form'>(!existing && editor ? 'describe' : 'form')
  const [desc, setDesc] = useState('')
  const [overlap, setOverlap] = useState<BotIdSuggestion['overlap'] | null>(null)
  const [adding, setAdding] = useState(false)
  const [startLook] = useState(() => pickLook(agents.filter((a) => a.kind === 'bot')))
  const [color, setColor] = useState(existing?.color ?? startLook.color)
  const [blade, setBlade] = useState<BladePattern>(existing?.blade ?? (existing ? 'solid' : startLook.blade))
  const [role, setRole] = useState(existing?.roleBy === 'owner' ? existing.role ?? '' : '')
  const [roleOwner, setRoleOwner] = useState(existing?.roleBy === 'owner')
  const [regen, setRegen] = useState(false)
  // Avatar parts: null = untouched (new Bots preview the server's fallback; nothing is sent unless the owner picks).
  const [avBase, setAvBase] = useState<AvatarSpec | null>(existing?.avatar ?? null)
  const [av, setAv] = useState<AvatarSpec | null>(existing?.avatar ?? null)
  const [pickArch, setPickArch] = useState('')
  const [avBusy, setAvBusy] = useState(false)
  const [badge, setBadge] = useState<BadgeId | 'none' | ''>(existing?.badge ?? '')

  if (!editor) return null
  const close = () => setEditor(null)
  // A template fills the form so its tools can be reviewed before the Bot is created.
  const useTemplate = (t: BotTemplate) => {
    setErr(null)
    setName(t.input.name ?? '')
    setInstructions(t.input.instructions ?? '')
    if (t.input.color) setColor(t.input.color)
    if (t.input.badge && t.input.badge !== 'auto') setBadge(t.input.badge)
    setTplTools(t.input.plugins ?? [])
    setTools(null)
    setStep('form')
  }
  const shownTools = tools ?? recommendTools(`${name}\n${instructions}`, tplTools)
  const toggleTool = (id: string, on: boolean) => setTools(on ? [...new Set([...shownTools, id])] : shownTools.filter((x) => x !== id))
  const intervals = INTERVALS.includes(hbMin) ? INTERVALS : [...INTERVALS, hbMin].sort((a, b) => a - b)

  const pro: Proactivity = {
    heartbeat: { enabled: hbOn, everyMinutes: hbMin, ...(hbGate ? { decisionsGate: true } : {}) },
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
    const pe = proError()
    if (pe) { setTab('proactivity'); setErr(pe); return }
    setBusy(true)
    setErr(null)
    try {
      const input = {
        name: name.trim(), instructions, model,
        ...(existing ? {} : { color, blade }),
        ...(existing && color !== existing.color ? { color } : {}),
        ...(existing && blade !== (existing.blade ?? 'solid') ? { blade } : {}),
        ...(badge !== (existing?.badge ?? '') ? { badge: badge || ('auto' as const) } : {}),
        ...(av && JSON.stringify(av) !== JSON.stringify(avBase) ? { avatar: av, avatarBy: 'owner' as const } : {}),
        ...roleFields({ value: role, owner: roleOwner, regen, creating: !existing }),
      }
      let saved
      if (existing) saved = await api.updateAgent(existing.id, { ...input, ...(proChanged ? { proactivity: pro } : {}), ...(ambition !== (existing.ambition ?? 'high') ? { ambition } : {}), ...(browserAgent !== (existing.browserAgent ?? 'default') ? { browserAgent } : {}), ...(browserFallback !== (existing.browserFallbackModel ?? '') ? { browserFallbackModel: browserFallback } : {}), ...(codeRunsOn !== (existing.codeRunsOn ?? 'mac') ? { codeRunsOn } : {}), ...(devMode && ctxChanged ? { context: ctxOverride } : {}) })
      else {
        saved = await api.createAgent({ ...input, ...(ambition !== 'high' ? { ambition } : {}), ...(browserAgent !== 'default' ? { browserAgent } : {}), ...(browserFallback ? { browserFallbackModel: browserFallback } : {}), ...(codeRunsOn !== 'mac' ? { codeRunsOn } : {}), ...(editor.homeCrewId ? { homeCrewId: editor.homeCrewId } : {}) })
        const plugins = applyToolChoices(saved.plugins ?? [], shownTools)
        if (JSON.stringify(plugins) !== JSON.stringify(saved.plugins ?? [])) saved = await api.updateAgent(saved.id, { plugins })
        if (proChanged) {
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
    if (!existing || !await askConfirm({ title: `Delete ${existing.name}?`, body: 'Its transcript will be removed.', confirmLabel: 'Delete', danger: true })) return
    try {
      await api.deleteAgent(existing.id)
      removeAgent(existing.id)
      await refreshAgents()
      close()
    } catch (e) {
      setErr(errText(e))
    }
  }

  const title = `${existing ? 'Edit' : 'New'} Bot`

  // New-Bot step 1: describe the job, get a suggested name, role and look, and a duplicate check.
  const describe = async (e: FormEvent) => {
    e.preventDefault()
    const d = desc.trim()
    if (!d) return
    setBusy(true)
    setErr(null)
    let sug: BotIdSuggestion | null = null
    try { sug = await api.botidSuggest(d) } catch { /* no suggestion: the plain form still works */ }
    setBusy(false)
    setInstructions(d)
    if (sug) { setName(sug.name); setRole(sug.role); setRoleOwner(false); setColor(sug.color); setBlade(sug.blade) }
    if (sug?.overlap) setOverlap(sug.overlap)
    else setStep('form')
  }
  const addJob = async () => {
    if (!overlap) return
    setBusy(true)
    setErr(null)
    try {
      await api.botidAppend(overlap.agentId, desc.trim())
      await refreshAgents()
      select(overlap.agentId)
      close()
    } catch (e2) {
      setErr(errText(e2))
      setBusy(false)
    }
  }
  if (overlap) {
    const o = overlap
    return adding ? (
      <Modal title={`Add this job to ${o.name}`} onClose={() => setAdding(false)} footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => setAdding(false)}>Back</button>
          <button type="button" className="btn primary" disabled={busy} aria-busy={busy} onClick={() => void addJob()}>Add to {o.name}</button>
        </>
      }>
        <div className="stack gap-3">
          <p>This will be added to {o.name}&apos;s instructions:</p>
          <pre className="append-preview">{desc.trim()}</pre>
          {err && <div className="error-text" role="alert">{err}</div>}
        </div>
      </Modal>
    ) : (
      <OverlapDialog name={o.name} role={o.role} onClose={() => setOverlap(null)} onUse={() => { select(o.agentId); close() }} onAdd={() => setAdding(true)} onCreate={() => { setOverlap(null); setStep('form') }} />
    )
  }
  if (step === 'describe') {
    return (
      <Modal title={title} onClose={close} footer={
        <>
          <button type="button" className="btn" onClick={() => setStep('form')}>Skip, I&apos;ll fill it in</button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" form="bot-describe" className="btn primary" disabled={busy || !desc.trim()} aria-busy={busy}>Continue</button>
        </>
      }>
        <form id="bot-describe" className="stack gap-3" onSubmit={(e) => void describe(e)}>
          <div className="row wrap gap-3">
            {BOT_TEMPLATES.map((t) => (
              <button key={t.id} type="button" className="chip" disabled={busy} title={t.description} onClick={() => useTemplate(t)}>{t.label}</button>
            ))}
          </div>
          <Field label="What is this Bot for?">
            {(id) => <textarea id={id} rows={4} autoFocus value={desc} placeholder="Keep my inbox tidy and draft replies" onChange={(e) => setDesc(e.target.value)} />}
          </Field>
          <span className="hint">Start from a template, or describe the job. Boathouse suggests a name, role and look, and checks whether a Bot already does this.</span>
          {err && <div className="error-text" role="alert">{err}</div>}
        </form>
      </Modal>
    )
  }
  const autoRole = existing?.roleBy === 'auto' && existing.role ? existing.role : fallbackRole(name, instructions, existing?.plugins ?? [])
  const shownAv: FullAvatar = cleanAvatar(av) ?? fallbackAvatar({ id: existing?.id, name: name || 'New Bot', role: roleOwner ? role : undefined, instructions, plugins: existing?.plugins })
  const setPart = (k: keyof FullAvatar, v: unknown) => setAv({ ...shownAv, [k]: v } as AvatarSpec)
  const detected = inferArchetype({ id: existing?.id, name: name || 'New Bot', role: roleOwner ? role : role || autoRole, instructions, plugins: existing?.plugins })
  const archId = pickArch || detected
  const keepPhoto = (a: FullAvatar): FullAvatar => (shownAv.photo ? { ...a, photo: shownAv.photo } : a)
  const applyArch = async () => {
    if (!existing) { setAv(keepPhoto(archetypeAvatar(archId, { name: name || 'New Bot' }))); return }
    setAvBusy(true); setErr(null)
    try {
      const a = await api.applyArchetype(existing.id, archId)
      if (a.avatar) { setAv(a.avatar); setAvBase(a.avatar) }
      await refreshAgents()
    } catch (e) { setErr(errText(e)) } finally { setAvBusy(false) }
  }
  const upload = (f: File | undefined) => { // downscale to a 256px square so the stored photo stays small
    if (!f) return
    const img = new Image(), url = URL.createObjectURL(f)
    img.onload = () => {
      const c = document.createElement('canvas'), n = 256, s = Math.min(img.width, img.height)
      c.width = c.height = n
      c.getContext('2d')?.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, n, n)
      URL.revokeObjectURL(url)
      setPart('photo', c.toDataURL('image/jpeg', 0.82))
    }
    img.onerror = () => { URL.revokeObjectURL(url); setErr('That image could not be read.') }
    img.src = url
  }
  const regenAvatar = async () => {
    if (!existing) return
    setAvBusy(true)
    setErr(null)
    try {
      const a = await api.regenAvatar(existing.id)
      if (a.avatar) { setAv(a.avatar); setAvBase(a.avatar) }
      await refreshAgents()
    } catch (e) { setErr(errText(e)) } finally { setAvBusy(false) }
  }
  const preview = { avatar: shownAv, id: existing?.id ?? 'new-bot', name: name || 'New Bot', color, blade, role: roleOwner ? role : role || autoRole, badge: badge || undefined, plugins: existing?.plugins, instructions, kind: 'bot' as const }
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
        <div className="tabs" role="tablist">
          {(['general', 'proactivity', ...(devMode && existing ? (['context'] as const) : [])] as const).map((t) => (
            <button key={t} type="button" role="tab" className="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {t === 'general' ? 'General' : t === 'proactivity' ? 'Proactivity' : 'Context'}
            </button>
          ))}
        </div>

        {tab === 'general' && (
          <>
            <div className="editor-id">
              <Avatar agent={preview} size="xl" />
              <Field label="Name">{(id) => <input id={id} required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            </div>
            <Field label="Role">
              {(id) => (
                <div className="role-row">
                  <input id={id} maxLength={ROLE_MAX} value={role} placeholder={autoRole} onChange={(e) => { setRole(e.target.value); setRoleOwner(true); setRegen(false) }} />
                  {(roleOwner || role) && <button type="button" className="btn" onClick={() => { setRole(''); setRoleOwner(false); setRegen(true) }}>Regenerate</button>}
                </div>
              )}
            </Field>
            <Field label="Instructions">
              {(id) => <textarea id={id} rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
            </Field>
            {!existing && (
              <fieldset className="tool-picks" aria-label="Tools">
                <legend className="hint">Tools</legend>
                {TOOL_CHOICES.map((c) => (
                  <label key={c.id} className="check"><input type="checkbox" checked={shownTools.includes(c.id)} onChange={(e) => toggleTool(c.id, e.target.checked)} />{c.label}</label>
                ))}
              </fieldset>
            )}
            <fieldset>
              <legend>Color</legend>
              <div className="ob-swatches" role="radiogroup" aria-label="Color">
                {Object.entries(BLADE_COLORS).map(([n, hex]) => <button key={n} type="button" role="radio" aria-checked={color.toLowerCase() === hex.toLowerCase()} aria-label={n} title={n} className={color.toLowerCase() === hex.toLowerCase() ? 'on' : ''} style={{ background: hex }} onClick={() => setColor(hex)} />)}
              </div>
            </fieldset>
            <fieldset>
              <legend>Pattern</legend>
              <div className="pat-grid" role="radiogroup" aria-label="Pattern">
                {BLADE_PATTERNS.map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={blade === p} className={blade === p ? 'on' : ''} onClick={() => setBlade(p)}>
                    <BladeSwatch color={color} pattern={p} width={28} />{BLADE_PATTERN_LABELS[p]}
                  </button>
                ))}
              </div>
            </fieldset>
            {!existing?.isMain && (
              <fieldset className="av-pick">
                <legend>Look</legend>
                <p className="hint">Detected: <b data-testid="av-detected">{archetypeById(detected)?.label ?? 'Generalist'}</b>. The body color and pattern are the Color and Pattern above.</p>
                <div className="av-actions">
                  <span title="Small preview"><Avatar agent={preview} size={28} /></span>
                  <button type="button" className="btn" onClick={() => setAv(keepPhoto(randomAvatar(String(Math.random()))))}>Randomize</button>
                  <button type="button" className="btn" onClick={() => setAv(keepPhoto(archetypeAvatar(detected, { id: existing?.id, name: name || 'New Bot' })))}>Reset to archetype</button>
                  <label className="btn" style={{ cursor: 'pointer' }}>Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-testid="av-photo" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} /></label>
                  {shownAv.photo && <button type="button" className="btn" onClick={() => { const { photo: _p, ...rest } = shownAv; setAv(rest as AvatarSpec) }}>Remove photo</button>}
                </div>
                <div className="av-grid">
                  <Field label="Shape">{(id) => <select id={id} value={shownAv.shape} onChange={(e) => setPart('shape', e.target.value)}>{AVATAR_SHAPES.map((i) => <option key={i} value={i}>{AVATAR_SHAPE_LABELS[i]}</option>)}</select>}</Field>
                  {([['expression', 'Expression', AVATAR_EXPRESSIONS], ['hat', 'Hat', AVATAR_HATS], ['eyewear', 'Eyewear', AVATAR_EYEWEAR], ['outfit', 'Outfit', AVATAR_OUTFITS], ['accessory', 'Accessory', AVATAR_ACCESSORIES], ['prop', 'Prop', AVATAR_PROPS], ['badge', 'Corner badge', AVATAR_BADGES], ['background', 'Background', AVATAR_BACKGROUNDS], ['glyph', 'Glyph', AVATAR_GLYPHS]] as const).map(([k, l, ids]) => (
                    <Field key={k} label={l}>{(id) => <select id={id} value={shownAv[k]} onChange={(e) => setPart(k, e.target.value)}>{ids.map((i) => <option key={i} value={i}>{AVATAR_LABELS[i]}</option>)}</select>}</Field>
                  ))}
                  <Field label="Accent">{(id) => <select id={id} value={shownAv.colors.accent} onChange={(e) => setAv({ ...shownAv, colors: { accent: e.target.value as AvatarSpec['colors']['accent'] } })}>{Object.keys(AVATAR_ACCENTS).map((i) => <option key={i} value={i}>{AVATAR_LABELS[i]}</option>)}</select>}</Field>
                  <label className="check"><input type="checkbox" checked={shownAv.blush} onChange={(e) => setPart('blush', e.target.checked)} />Blush</label>
                </div>
                <div className="av-actions">
                  <select aria-label="Archetype" value={archId} onChange={(e) => setPickArch(e.target.value)}>{ARCHETYPE_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
                  <button type="button" className="btn" disabled={avBusy} aria-busy={avBusy} onClick={() => void applyArch()}>Apply archetype</button>
                  {existing && <button type="button" className="btn" disabled={avBusy} aria-busy={avBusy} onClick={() => void regenAvatar()}>Regenerate</button>}
                </div>
              </fieldset>
            )}
            <fieldset>
              <legend>Badge</legend>
              <div className="badge-pick" role="radiogroup" aria-label="Badge">
                {([['', 'Auto'], ['none', 'None']] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={badge === v} className={badge === v ? 'on' : ''} onClick={() => setBadge(v)}>{l}</button>)}
                {BADGES.map((b) => <button key={b.id} type="button" role="radio" aria-checked={badge === b.id} className={badge === b.id ? 'on' : ''} onClick={() => setBadge(b.id)}><Icon name={BADGE_ICON[b.id]} size={14} />{b.label}</button>)}
              </div>
            </fieldset>
            <Field label="Model">{(id) => <ModelField id={id} value={model} none="Use default" onChange={setModel} />}</Field>
            <Field label="Ambition">{(id) => <><select id={id} value={ambition} onChange={(e) => setAmbition(e.target.value as AmbitionLevel)}>{AMBITION_LEVELS.map((l) => <option key={l} value={l}>{l[0]!.toUpperCase() + l.slice(1)}</option>)}</select><span className="hint desc">How far the Bot pushes past the literal ask: plans real tasks, aims higher and checks its work.</span></>}</Field>
            <BrowserAgentFields agent={browserAgent} fallback={browserFallback} onAgent={setBrowserAgent} onFallback={setBrowserFallback} />
            <Field label="Code mode runs on">{(id) => <><select id={id} value={codeRunsOn} onChange={(e) => setCodeRunsOn(e.target.value as CodeRunsOn)}><option value="mac">This Mac</option><option value="box">Bot's computer</option></select><span className="hint desc">Where the Bot's scripts run. This Mac works for every Bot, in a sandbox with no network, files or secrets. Bot's computer needs Bot computers turned on for this Bot.</span></>}</Field>
            {devMode && existing && <BotAgentBox agentId={existing.id} current={existing.agentBox} onSaved={refreshAgents} />}
            {devMode && existing && <BotEngines agentId={existing.id} current={existing.capabilities ?? {}} onSaved={refreshAgents} />}
          </>
        )}

        {tab === 'proactivity' && (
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
            {hbOn && (
              <div className="pro-row">
                <div className="grow">
                  <div className="item-title">Skip quiet checks with OpenAI</div>
                  <span className="hint">Sends the heartbeat summary text to OpenAI to skip turns when nothing needs you. Needs an OpenAI key.</span>
                </div>
                <Switch checked={hbGate} onChange={setHbGate} label="Skip quiet checks with OpenAI" />
              </div>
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

        {tab === 'context' && existing && (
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
