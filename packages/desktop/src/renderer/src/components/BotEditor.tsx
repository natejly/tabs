import { SETTINGS_PATHS } from '@boathouse/protocol'
import { ACT_ON_OWN_CONFIRMATION_COPY, needsActConfirmation, grantName, AMBITION_LEVELS, MATE_COLORS, type MateColor, MATE_SHAPE_LABELS, MATE_SHAPES, mateFor, BADGES, BLADE_COLORS, BLADE_PATTERN_LABELS, BLADE_PATTERNS, DEFAULT_PROACTIVITY, cleanAvatar, fallbackAvatar, fallbackRole, pickLook, ROLE_MAX, type AmbitionLevel, type CodeEngineId, CODE_ENGINE_LABELS, CODE_ENGINES, type CodeRunsOn, type AvatarSpec, type FullAvatar, type BadgeId, type BladePattern, type Proactivity, type ResolvedContext } from '@boathouse/protocol'
import type { Agent, CapabilitySlot, Device } from '@boathouse/protocol'
import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'

import { api, errText, type BotIdSuggestion } from '../api'
import { confirmText, defaultLabel, labelOf, optionDisabled, optionLabel, visibleSlots } from '../lib/capabilities'
import { instanceLabel, runOnLabelOf, runOnOf, runOnPatch, type RunOnValue } from '../plugins/devices/devices'
import { roleFields } from '../lib/botIdForm'
import { LEVEL_ITEMS, MODE_LABEL, modeOf, modePatch, PLAN_DESC, SKIP_CONFIRM_COPY, SKIP_DESC, type ComposerMode } from '../lib/composerMode'
import { contrastOn } from '../lib/botColor'
import { botDeleteCopy } from '../lib/undoDelete'
import { BOT_TEMPLATES, type BotTemplate } from '../lib/templates'
import { ALL_TOOLS, TOOL_CHOICES, applyToolChoices } from '../lib/recommendTools'
import './editor-fidelity.css'
import { OverlapDialog } from './OverlapDialog'
import { useApp } from '../context'
import { intervalLabel, isValidHHMM } from '../lib/format'
import { Crewmate } from './crewmate/Crewmate'
import { MOOD_IDS, seedFromId, type Mood } from './crewmate/geometry'
import { askConfirm, Field, Modal, Spinner, Switch, Button, Tip, Checkbox, Tabs } from '../ui'
import { ModelField } from './ModelSelect'
import { revalidateStartCoding, startEngines } from '../lib/startCoding'
import { useCell } from '../lib/swrCell'
import { codingModelOptions, keepCodingModel } from '../lib/codingModel'
import { overrideOf } from '../lib/context'
import { ContextFields, ContextPreview, resolvedGlobal } from '../pages/SettingsContext'
import { MemoryPage } from '../plugins/memory/SettingsMemory'
import { Jobs } from '../plugins/insight/settings'
import { BotComputers } from '../plugins/computer/SettingsComputer'
import { ProactiveCheckins } from '../plugins/routines/ScheduleSettings'
import { AddRoutine } from './AddRoutine'
import { RoutineList } from './Lists'
import { RecoveryPanel } from './Recovery'
import { Sec } from '../pages/common'
import { formatUsd } from '../lib/format'
import { botApps } from '../lib/plugins'
import type { BotTab } from '../lib/nav'
import type { AppRow } from '@boathouse/protocol'
import { t } from '../../../shared/i18n'
import { t as tr } from '../../../shared/i18n'

const TAB_LABEL: Record<BotTab, string> = { general: 'General', proactivity: 'Proactivity', memory: 'Memory', routines: 'Routines', spending: 'Spending', computer: 'Computer', context: 'Context' }
const MOOD_LABEL: Record<Mood, string> = { idle: 'Idle', happy: 'Happy', thinking: 'Thinking', working: 'Working', waiting: 'Waiting', surprised: 'Surprised', sad: 'Sad', error: 'Error', sleepy: 'Sleepy', done: 'Done', love: 'Love', watching: 'Watching' }
/** The status word per mood; the preview card reads "Idle · Ready". */
const MOOD_CALL: Record<Mood, string> = { idle: 'Ready', happy: 'Happy', thinking: 'Thinking', working: 'Working', waiting: 'Needs you', surprised: 'Surprised', sad: 'Sad', error: 'Something broke', sleepy: 'Paused', done: 'Finished', love: 'Love', watching: 'Watching a task' }
const moodLine = (m: Mood) => (MOOD_LABEL[m] === MOOD_CALL[m] ? MOOD_CALL[m] : `${MOOD_LABEL[m]} · ${MOOD_CALL[m]}`)
const MATE_COLOR_IDS = Object.keys(MATE_COLORS) as MateColor[]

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
    if (warn && !await askConfirm({ title: t('Switch engine?'), body: warn })) return
    try { await api.setCapability(s.id, v || null, agentId); setMine((m) => { const n = { ...m }; if (v) n[s.id] = v; else delete n[s.id]; return n }); await onSaved() } catch (e) { setErr(errText(e)) }
  }
  return (
    <details className="card" onToggle={load}>
      <summary><strong>{t('Engines')}</strong></summary>
      <div className="stack gap">
        {!slots && !err && <Spinner label={t('Loading engines')} />}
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
function BotRunOn({ agentId, current, runOn, onSaved }: { agentId: string; current: string | null | undefined; runOn: string | null | undefined; onSaved(): Promise<void> | void }) {
  const { settings } = useApp()
  const [devices, setDevices] = useState<Device[]>([])
  const [mine, setMine] = useState<RunOnValue>(runOnOf({ agentBox: current, runOn }))
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.devices().then(setDevices).catch((e) => setErr(errText(e))) }, [])
  const set = async (v: RunOnValue) => {
    setErr(null)
    try { await api.updateAgent(agentId, runOnPatch(v)); setMine(v); await onSaved() } catch (e) { setErr(errText(e)) }
  }
  return (
    <Field label={t('Run work on')} error={err}>{(id) => (<>
      <select id={id} value={mine} onChange={(e) => void set(e.target.value as RunOnValue)}>
        <option value="default">{t('Same as Settings ({v0})', { v0: runOnLabelOf(runOnOf(settings, 'auto'), devices) })}</option>
        <option value="cloud">{t('Cloud')}</option><option value="local">{t('Local')}</option>
        {devices.filter((d) => d.canRunAgents && d.kind !== 'phone').map((d) => <option key={d.id} value={`machine:${d.id}`}>{d.label}</option>)}
      </select>
      <span className="hint desc">{t('Where this Bot runs commands and files when it does not pick a computer. Cloud is the computer the server runs on; Local is where you are using Tabs. Auto (in Settings) uses Cloud, and Local only when a task needs it.')}</span>
    </>)}</Field>
  )
}

/** The chat's permission mode (the composer chip's four choices and Plan first), set from Bot settings. Same fields as the chip (modeOf/modePatch); saved as the Bot's own value, so New chat keeps it. */
function BotPermissionMode({ agent, onSaved }: { agent: { id: string; autonomy?: 'careful' | 'balanced' | 'high'; skipPermissions?: boolean; autoMode?: boolean; autonomyBase?: 'careful' | 'balanced' | 'high'; autoBase?: boolean; planMode?: boolean }; onSaved(): Promise<unknown> | void }) {
  const { settings } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const mode = modeOf(agent, settings.autonomy)
  const plan = !!agent.planMode
  // What a new chat will start with: differs from `mode` after a chip pick in this chat.
  const own: ComposerMode = agent.skipPermissions ? 'skip' : modeOf({ autonomy: agent.autonomyBase, autoMode: agent.autoBase ?? agent.autoMode }, settings.autonomy)
  const save = (patch: Parameters<typeof api.updateAgent>[1]) => api.updateAgent(agent.id, patch).then(() => { setErr(null); return onSaved() }).catch((e) => setErr(errText(e)))
  const setMode = async (next: ComposerMode) => {
    if (next === mode) return
    if (next === 'skip' && !await askConfirm({ title: t('Skip permissions?'), body: SKIP_CONFIRM_COPY, confirmLabel: t('Skip permissions'), danger: true })) return
    if (next !== 'skip' && needsActConfirmation(mode === 'skip' ? 'act' : mode, next) && !await askConfirm({ title: t('Act on its own?'), body: `${ACT_ON_OWN_CONFIRMATION_COPY} ${t('Set here, it also applies to every new chat with this Bot.')}`, confirmLabel: t('Turn on') })) return
    await save({ ...modePatch(next), lasting: true })
  }
  const desc = mode === 'skip' ? SKIP_DESC : LEVEL_ITEMS.find((l) => l.id === mode)?.desc
  return (
    <>
      {err && <div className="error-text" role="alert">{err}</div>}
      <Field setting="autonomy.skip-permissions" label={t('Permission mode')}>{(id) => (<>
        <select id={id} value={mode} onChange={(e) => void setMode(e.target.value as ComposerMode)}>
          {LEVEL_ITEMS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          <option value="skip">{MODE_LABEL.skip}</option>
        </select>
        <span className="hint desc">{desc}. {own === mode ? t('Kept for every new chat with this Bot. The mode chip in a chat changes that chat only.') : t('Picked in this chat only. New chats start with {own}.', { own: MODE_LABEL[own] })}</span>
      </>)}</Field>
      {own !== mode && mode !== 'skip' && <div className="row gap"><Button type="button" size="sm" onClick={() => void save({ ...modePatch(mode), lasting: true })}>{t('Keep for new chats')}</Button></div>}
      <div className="row gap">
        <span className="grow stack"><span className="item-title">{t('Plan first')}</span><span className="hint">{PLAN_DESC}. {t('This chat only.')}</span></span>
        <Switch checked={plan} onChange={(on) => void save({ planMode: on })} label={t('Plan first')} />
      </div>
    </>
  )
}

/** Per-Bot standing approvals and apps. Saves at once. */
function BotPermissions({ agent, devMode, onSaved }: { agent: { id: string; allowTools?: string[] }; devMode: boolean; onSaved(): Promise<unknown> | void }) {
  const [err, setErr] = useState<string | null>(null)
  const run = (patch: { allowTools?: string[] }) => api.updateAgent(agent.id, patch).then(() => { setErr(null); return onSaved() }).catch((e) => setErr(errText(e)))
  const tools = agent.allowTools ?? []
  return (
    <>
      {err && <div className="error-text" role="alert">{err}</div>}
      <fieldset data-setting="autonomy.standing">
        <legend>{t('Always allowed')}</legend>
        {tools.length === 0 && <span className="hint">{t('Nothing yet. Choose Always allow on an approval card to add one.')}</span>}
        {tools.map((t) => (
          <div key={t} className="row gap">
            <span className="grow">{devMode ? <code>{t}</code> : <>{grantName(t)}</>}</span>
            <Button type="button" aria-label={`Remove ${t}`} onClick={() => void run({ allowTools: tools.filter((x) => x !== t) })} variant="ghost" size="sm">{tr('Remove')}</Button>
          </div>
        ))}
      </fieldset>
      <BotApps agentId={agent.id} />
    </>
  )
}

/** The apps this Bot may use: one switch each (was "Used by" on every app's page). */
function BotApps({ agentId }: { agentId: string }) {
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => api.managePlugins().then(setRows).catch((e) => setErr(errText(e)))
  useEffect(() => { void load() }, [])
  const apps = botApps(rows ?? [])
  const toggle = (r: AppRow, v: boolean) => api.setAppAgent(r.id, agentId, v).then(load).catch((e) => setErr(errText(e)))
  return (
    <fieldset data-setting="apps.used-by">
      <legend>{t('Apps this Bot can use')}</legend>
      {err && <span className="error-text" role="alert">{err}</span>}
      {rows && apps.length === 0 && <span className="hint">{t('No apps connected.')}</span>}
      {apps.map((r) => (
        <Checkbox key={r.id} checked={r.usedBy.includes(agentId)} onChange={(v) => void toggle(r, v)} label={<>{r.name}{r.state !== 'ready' && <span className="hint"> {t('(needs setup)')}</span>}{!r.enabledGlobally && <span className="hint"> {t('(off for the whole app)')}</span>}</>} />
      ))}
    </fieldset>
  )
}

/** This Bot's day: the daily limit that applies to it (set in Settings > Models), and what it has spent today. */
function BotSpending({ agentId }: { agentId: string }) {
  const { settings } = useApp()
  const [today, setToday] = useState<number | null>(null)
  useEffect(() => { api.usage(1).then((d) => setToday(d.today.perBot?.[agentId] ?? 0)).catch(() => {}) }, [agentId])
  const cap = settings.budget.dailyUsdPerBot
  return (
    <div className="stack gap">
      <div className="row gap"><span className="grow item-title">{t('Today')}</span><span className="tnum">{today === null ? '' : formatUsd(today)}</span></div>
      <div className="row gap">
        <span className="grow stack"><span className="item-title">{t('Daily limit')}</span><span className="hint">{t('{v0} It is the same for every Bot and is changed in {spending}.', { v0: cap > 0 ? `${formatUsd(cap)} a day for every Bot.` : 'No limit.', spending: SETTINGS_PATHS.spending })}</span></span>
      </div>
    </div>
  )
}

/** The editor's frame: a dialog for a new Bot; inline (the Details tab's settings) for an existing one. */
function EditorShell({ inline, title, onClose, footer, children }: { inline: boolean; title: ReactNode; onClose(): void; footer: ReactNode; children: ReactNode }) {
  if (!inline) return <Modal title={title} onClose={onClose} footer={footer}>{children}</Modal>
  return <section className="pane-section" id="bot-settings" data-testid="bot-settings"><h3 className="pane-title">{title}</h3>{children}<div className="row gap">{footer}</div></section>
}

export function BotEditor({ embed }: { embed?: { agent: Agent; tab?: BotTab; more?: boolean } } = {}) {
  const { editor, setEditor, agents, devMode, refreshAgents, select, removeAgent, settings, routines, tasks, patchSettings, instance } = useApp()
  const ed = embed ?? editor
  const existing = ed?.agent
  const initialPro: Proactivity = existing?.proactivity ?? DEFAULT_PROACTIVITY
  const [tab, setTab] = useState<BotTab>(ed?.tab ?? 'general')
  const [name, setName] = useState(existing?.name ?? '')
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [model, setModel] = useState(existing?.model ?? '')
  const [ambition, setAmbition] = useState<AmbitionLevel>(existing?.ambition ?? 'high')
  const [codeRunsOn, setCodeRunsOn] = useState<CodeRunsOn>(existing?.codeRunsOn ?? instance?.codeRunsOn ?? 'mac')
  const [codingEngine, setCodingEngine] = useState<CodeEngineId | ''>(existing?.codingEngine ?? '')
  const [codingModel, setCodingModel] = useState(existing?.codingModel ?? '')
  const engines = useCell(startEngines) // the New tab's start-engines list: each engine's own models (the CLI's, once it is ready)
  useEffect(() => { void revalidateStartCoding() }, [])
  const engineModels = codingEngine ? engines.value?.find((e) => e.id === codingEngine)?.models : undefined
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
  // New Bots: every tool, checked for review; null until the user unchecks one.
  const [tools, setTools] = useState<string[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // Identity: look, role line, badge. New Bots start from the least-used look.
  const [step, setStep] = useState<'describe' | 'form'>(!existing && ed ? 'describe' : 'form')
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
  // A new Bot gets an explicit random Crewmate so the id it is given later cannot change how it looks.
  const [av, setAv] = useState<AvatarSpec | null>(() => existing?.avatar ?? cleanAvatar({ mate: { shape: MATE_SHAPES[Math.floor(Math.random() * MATE_SHAPES.length)], color: MATE_COLOR_IDS[Math.floor(Math.random() * MATE_COLOR_IDS.length)] } }))
  const [previewMood, setPreviewMood] = useState<Mood>('idle')
  const [badge, setBadge] = useState<BadgeId | 'none' | ''>(existing?.badge ?? '')

  if (!ed) return null
  const close = embed ? () => setBusy(false) : () => setEditor(null) // inline: Save keeps the page, so only the busy state resets
  // A template fills the form so its tools can be reviewed before the Bot is created.
  const useTemplate = (t: BotTemplate) => {
    setErr(null)
    setName(t.input.name ?? '')
    setInstructions(t.input.instructions ?? '')
    if (t.input.color) setColor(t.input.color)
    if (t.input.badge && t.input.badge !== 'auto') setBadge(t.input.badge)
    setTools(null)
    setStep('form')
  }
  const shownTools = tools ?? ALL_TOOLS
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
      if (existing) saved = await api.updateAgent(existing.id, { ...input, ...(proChanged ? { proactivity: pro } : {}), ...(ambition !== (existing.ambition ?? 'high') ? { ambition } : {}), ...(codeRunsOn !== (existing.codeRunsOn ?? instance?.codeRunsOn ?? 'mac') ? { codeRunsOn } : {}), ...(codingEngine !== (existing.codingEngine ?? '') ? { codingEngine } : {}), ...(codingModel !== (existing.codingModel ?? '') ? { codingModel } : {}), ...(devMode && ctxChanged ? { context: ctxOverride } : {}) })
      else {
        saved = await api.createAgent({ ...input, ...(ambition !== 'high' ? { ambition } : {}), ...(codeRunsOn !== (instance?.codeRunsOn ?? 'mac') ? { codeRunsOn } : {}), ...(codingEngine ? { codingEngine } : {}), ...(codingModel ? { codingModel } : {}) })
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
    if (!existing || !await askConfirm({ ...botDeleteCopy(existing.name), danger: true })) return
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
  const tint = MATE_COLORS[mateFor(existing?.id, av, existing?.isMain).color] // the chosen Crewmate color: Save, focus ring, selected tiles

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
          <Button type="button" onClick={() => setAdding(false)}>{t('Back')}</Button>
          <Button type="button" disabled={busy} loading={busy} onClick={() => void addJob()} variant="primary">{t('Add to {name}', { name: o.name })}</Button>
        </>
      }>
        <div className="stack gap-3">
          <p>{t("This will be added to {name}'s instructions:", { name: o.name })}</p>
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
          <Button type="button" onClick={() => setStep('form')}>{t("Skip, I'll fill it in")}</Button>
          <span className="spacer" />
          <Button type="button" onClick={close}>{t('Cancel')}</Button>
          <Button type="submit" form="bot-describe" disabled={busy || !desc.trim()} loading={busy} variant="primary">{t('Continue')}</Button>
        </>
      }>
        <form id="bot-describe" className="stack gap-3" onSubmit={(e) => void describe(e)}>
          <div className="row wrap gap-3">
            {BOT_TEMPLATES.map((t) => (
              <Tip key={t.id} label={t.description}><button type="button" className="chip" disabled={busy} onClick={() => useTemplate(t)}>{t.label}</button></Tip>
            ))}
          </div>
          <Field label={t('What is this Bot for?')}>
            {(id) => <textarea id={id} rows={4} autoFocus value={desc} placeholder={t('Keep my inbox tidy and draft replies')} onChange={(e) => setDesc(e.target.value)} />}
          </Field>
          <span className="hint">{t('Start from a template, or describe the job. Tabs suggests a name, role and look, and checks whether a Bot already does this.')}</span>
          {err && <div className="error-text" role="alert">{err}</div>}
        </form>
      </Modal>
    )
  }
  const autoRole = existing?.roleBy === 'auto' && existing.role ? existing.role : fallbackRole(name, instructions, existing?.plugins ?? [])
  const shownAv: FullAvatar = cleanAvatar(av) ?? fallbackAvatar({ id: existing?.id, name: name || 'New Bot', role: roleOwner ? role : undefined, instructions, plugins: existing?.plugins })
  const setPart = (k: keyof FullAvatar, v: unknown) => setAv({ ...shownAv, [k]: v } as AvatarSpec)
  const crew = mateFor(existing?.id, shownAv, existing?.isMain)
  const setCrew = (c: Partial<typeof crew>) => setAv({ ...shownAv, mate: { ...crew, ...c } })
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
  return (
    <EditorShell
      inline={!!embed}
      title={embed ? t('Bot settings') : <>{title}<span className="ed-sub" aria-hidden="true">{existing && (tab === 'routines' || tab === 'memory') ? (tab === 'memory' ? t('Memory changes save as you make them. Bot settings save when you press Save.') : t('Routine changes save as you make them. Bot settings save when you press Save.')) : <>{t('Changes show live. Nothing is saved until you press {v0}.', { v0: existing ? 'Save' : 'Create' })}</>}</span></>}
      onClose={close}
      footer={
        <>
          {existing && !existing.isMain && <Button type="button" onClick={del} variant="danger">{t('Delete')}</Button>}
          <span className="spacer" />
          {!name.trim() && !busy && <span className="hint" id="ed-why">{t('Give the Bot a name to {v0}.', { v0: existing ? 'save' : 'create it' })}</span>}
          {!embed && <Button type="button" onClick={close} className="ed-cancel">{t('Cancel')}</Button>}
          <Button type="submit" form="bot-editor" style={{ '--ed': tint, '--ed-contrast': contrastOn(tint) } as CSSProperties} disabled={busy || !name.trim()} aria-describedby={!name.trim() ? 'ed-why' : undefined} loading={busy} variant="primary" className="ed-save">{existing ? t('Save') : t('Create')}</Button>
        </>
      }
    >
      <form id="bot-editor" className="stack gap-4 ed" style={{ '--ed': tint } as CSSProperties} onSubmit={submit}>
        <Tabs label={t('Bot sections')} value={tab} onChange={setTab} tabs={(['general', 'proactivity', ...(existing ? (['memory', 'routines', 'spending', 'computer'] as const) : []), ...(devMode && existing ? (['context'] as const) : [])] as const).map((t) => ({ value: t, label: TAB_LABEL[t] }))} />

        {tab === 'general' && (
          <>
            {existing && <BotPermissionMode agent={agents.find((a) => a.id === existing.id) ?? existing} onSaved={refreshAgents} />}
            <div className="ed-grid">
              <div className="ed-card" data-testid="editor-preview">
                <div className="crew-preview"><Crewmate shape={crew.shape} color={crew.color} mood={previewMood} size={220} seed={seedFromId(existing?.id ?? 'new-bot')} photo={shownAv.photo} label={`${name || 'New Bot'}, ${previewMood}`} /></div>
                <div className="ed-card-id">
                  <div className="ed-card-name">{name || t('Unnamed')}</div>
                  <div className="ed-card-call">{moodLine(previewMood)}</div>
                </div>
              </div>
              <div className="ed-fields">
                <Field label={t('Name')}>{(id) => <input id={id} className="ed-name" required autoFocus={!existing} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
                {!existing?.isMain && (
                  <>
                    <div className="ed-group">
                      <div className="ed-label">{t('Shape')}</div>
                      <div className="crew-row ed-shapes" role="radiogroup" aria-label={t('Avatar shape')}>
                        {MATE_SHAPES.map((sh, i) => (
                          <Tip key={sh} label={MATE_SHAPE_LABELS[sh]}><button type="button" role="radio" aria-checked={crew.shape === sh} aria-label={MATE_SHAPE_LABELS[sh]} className={crew.shape === sh ? 'crew-opt on' : 'crew-opt'} onClick={() => setCrew({ shape: sh })}>
                            <Crewmate shape={sh} color={crew.color} size={40} seed={i + 3} track={false} label="" />
                          </button></Tip>
                        ))}
                      </div>
                    </div>
                    <div className="ed-group">
                      <div className="ed-label">{t('Color')}</div>
                      <div className="crew-row ed-colors" role="radiogroup" aria-label={t('Avatar color')}>
                        {MATE_COLOR_IDS.map((c) => <Tip key={c} label={c[0].toUpperCase() + c.slice(1)}><button type="button" role="radio" aria-checked={crew.color === c} aria-label={c[0].toUpperCase() + c.slice(1)} className={crew.color === c ? 'crew-swatch on' : 'crew-swatch'} style={{ background: MATE_COLORS[c] }} onClick={() => setCrew({ color: c })} /></Tip>)}
                      </div>
                    </div>
                    <div className="av-actions ed-photo">
                      <Button type="button" onClick={() => setCrew({ shape: MATE_SHAPES[Math.floor(Math.random() * MATE_SHAPES.length)], color: MATE_COLOR_IDS[Math.floor(Math.random() * MATE_COLOR_IDS.length)] })}>{t('Randomize')}</Button>
                      <label className="btn">{t('Upload photo')}<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-testid="av-photo" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} /></label>
                      {shownAv.photo && <Button type="button" onClick={() => { const { photo: _p, ...rest } = shownAv; setAv(rest as AvatarSpec) }}>{t('Remove photo')}</Button>}
                    </div>
                  </>
                )}
              </div>
            </div>
            {!existing?.isMain && (
              <div className="ed-group">
                <div className="ed-label" id="crew-moods-h">{t('Preview a mood')}</div>
                <div className="crew-row crew-moods" role="group" aria-labelledby="crew-moods-h">
                  {MOOD_IDS.map((m) => (
                    <Tip key={m} label={MOOD_CALL[m]}><button type="button" aria-pressed={previewMood === m} aria-label={MOOD_LABEL[m]} className={previewMood === m ? 'crew-mood on' : 'crew-mood'} onClick={() => setPreviewMood(m)}>
                      <span aria-hidden="true">{MOOD_LABEL[m]}</span>
                    </button></Tip>
                  ))}
                </div>
              </div>
            )}
            <details className="ed-more" open={!existing || !!ed?.more}>
              <summary>{t('More')}</summary>
              <div className="ed-more-body">
                <Field label={t('Role')}>
                  {(id) => (
                    <div className="role-row">
                      <input id={id} maxLength={ROLE_MAX} value={role} placeholder={autoRole} onChange={(e) => { setRole(e.target.value); setRoleOwner(true); setRegen(false) }} />
                      {(roleOwner || role) && <Button type="button" onClick={() => { setRole(''); setRoleOwner(false); setRegen(true) }}>{t('Regenerate')}</Button>}
                    </div>
                  )}
                </Field>
                <Field label={t('Instructions')}>
                  {(id) => <textarea id={id} data-text-replace rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}
                </Field>
                {!existing && (
                  <fieldset className="tool-picks" aria-label={t('Tools')}>
                    <legend className="hint">{t('Tools')}</legend>
                    {[...new Set(TOOL_CHOICES.map((c) => c.section))].map((s) => (
                      <div key={s} className="stack"><span className="hint">{s === 'Apps' ? t('Apps') : `Core: ${s}`}</span>
                        {TOOL_CHOICES.filter((c) => c.section === s).map((c) => (
                          <Checkbox key={c.id} checked={shownTools.includes(c.id)} onChange={(v) => toggleTool(c.id, v)} label={<>{c.label}</>} />
                        ))}</div>
                    ))}
                  </fieldset>
                )}
                <fieldset>
                  <legend>{t('Accent color')}</legend>
                  <div className="ob-swatches" role="radiogroup" aria-label={t('Color')}>
                    {Object.entries(BLADE_COLORS).map(([n, hex]) => <Tip key={n} label={n}><button type="button" role="radio" aria-checked={color.toLowerCase() === hex.toLowerCase()} aria-label={n} className={color.toLowerCase() === hex.toLowerCase() ? 'on' : ''} style={{ background: hex }} onClick={() => setColor(hex)} /></Tip>)}
                  </div>
                </fieldset>
                <Field setting="models.per-bot" label={t('Model')}>{(id) => <ModelField id={id} value={model} none="Use default" onChange={setModel} />}</Field>
                <Field setting="models.per-bot-coding-engine" label={t('Coding engine')}>{(id) => <><select id={id} value={codingEngine} onChange={(e) => { const next = e.target.value as CodeEngineId | ''; setCodingEngine(next); setCodingModel((m) => keepCodingModel(m, next ? engines.value?.find((x) => x.id === next)?.models : undefined)) }}><option value="">{t('Use default')}</option>{CODE_ENGINES.map((e) => <option key={e} value={e}>{CODE_ENGINE_LABELS[e]}</option>)}</select><span className="hint desc">{t('Which CLI runs this Bot\'s coding sessions. The default is in {codingAgents}.', { codingAgents: SETTINGS_PATHS.codingAgents })}</span></>}</Field>
                <Field setting="models.per-bot-coding-model" label={t('Coding model')}>{(id) => <><select id={id} value={codingModel} disabled={!codingEngine} onChange={(e) => setCodingModel(e.target.value)}><option value="">{t('Engine default')}</option>{codingModelOptions(codingModel, engineModels).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select><span className="hint desc">{codingEngine ? t('The model this engine\'s CLI uses for this Bot\'s coding sessions, from the models it lists. A session started with its own model keeps that one.') : t('Pick a coding engine first: each engine lists its own models.')}</span></>}</Field>
                <Field label={t('Ambition')}>{(id) => <><select id={id} value={ambition} onChange={(e) => setAmbition(e.target.value as AmbitionLevel)}>{AMBITION_LEVELS.map((l) => <option key={l} value={l}>{l[0]!.toUpperCase() + l.slice(1)}</option>)}</select><span className="hint desc">{t('How far the Bot pushes past the literal ask: plans real tasks, aims higher and checks its work.')}</span></>}</Field>
                <Field label={t('Code mode runs on')}>{(id) => <><select id={id} value={codeRunsOn} onChange={(e) => setCodeRunsOn(e.target.value as CodeRunsOn)}><option value="mac">{t('Server sandbox ({v0})', { v0: instanceLabel(instance) })}</option><option value="box">{t('Bot\'s computer')}</option></select><span className="hint desc">{t('Where the Bot\'s scripts run. The server sandbox works for every Bot, with no network, files or secrets, when {v0} supports it. Bot\'s computer needs Bot computers turned on for this Bot. If the first is not available the other is used.', { v0: instanceLabel(instance) })}</span></>}</Field>
                {existing && <BotPermissions agent={agents.find((a) => a.id === existing.id) ?? existing} devMode={devMode} onSaved={refreshAgents} />} {/* live row: the editor's own copy is from when it opened, so a Remove would not show */}
                {existing && <BotRunOn agentId={existing.id} current={existing.agentBox} runOn={existing.runOn} onSaved={refreshAgents} />}
                {devMode && existing && <BotEngines agentId={existing.id} current={existing.capabilities ?? {}} onSaved={refreshAgents} />}
              </div>
            </details>
          </>
        )}

        {tab === 'proactivity' && (
          <>
            <div className="pro-row">
              <div className="grow"><div className="item-title">{t('Heartbeat')}</div><span className="hint">{t('Lets the Bot check in on its own every so often, not only when you write.')}</span></div>
              <Switch checked={hbOn} onChange={setHbOn} label={t('Heartbeat')} />
            </div>
            {hbOn && (
              <Field label={t('How often')} error={hbMin < MIN_INTERVAL ? `At least ${MIN_INTERVAL} minutes` : undefined}>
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
                  <div className="item-title">{t('Skip quiet checks with OpenAI')}</div>
                  <span className="hint">{t('Sends the heartbeat summary text to OpenAI to skip turns when nothing needs you. Needs an OpenAI key.')}</span>
                </div>
                <Switch checked={hbGate} onChange={setHbGate} label={t('Skip quiet checks with OpenAI')} />
              </div>
            )}
            <div className="pro-row">
              <div className="grow"><div className="item-title">{t('Active hours')}</div><span className="hint">{t('The Bot only checks in between these times.')}</span></div>
              <Switch checked={ahOn} onChange={setAhOn} label={t('Active hours')} />
            </div>
            {ahOn && (
              <div className="row gap-3">
                <Field label={t('From')}>{(id) => <input id={id} type="time" value={ahStart} aria-invalid={!isValidHHMM(ahStart)} onChange={(e) => setAhStart(e.target.value)} />}</Field>
                <Field label={t('Until')}>{(id) => <input id={id} type="time" value={ahEnd} aria-invalid={!isValidHHMM(ahEnd)} onChange={(e) => setAhEnd(e.target.value)} />}</Field>
              </div>
            )}
            <div className="pro-row">
              <div className="grow"><div className="item-title">{t('Daily digest')}</div><span className="hint">{t('One morning summary of anything it held back.')}</span></div>
              <Switch checked={dgOn} onChange={setDgOn} label={t('Daily digest')} />
            </div>
            {dgOn && <div className="row gap-3"><Field label={t('Digest time')}>{(id) => <input id={id} type="time" value={dgTime} aria-invalid={!isValidHHMM(dgTime)} onChange={(e) => setDgTime(e.target.value)} />}</Field></div>}
          </>
        )}

        {tab === 'context' && existing && (
          <>
            <div className="pro-row">
              <div className="grow stack">
                <span className="item-title">{t('Custom context for this Bot')}</span>
                <span className="hint">{t('Off: follows {context}.', { context: SETTINGS_PATHS.context })}</span>
              </div>
              <Switch checked={ctxOn} onChange={(v) => { setCtxOn(v); if (!v) setCtxVal(global) }} label={t('Custom context for this Bot')} />
            </div>
            {ctxOn && <ContextFields value={ctxVal} onChange={setCtxVal} />}
            <ContextPreview agentId={existing.id} value={ctxOn ? ctxVal : global} />
          </>
        )}

        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
      {/* outside the form: their buttons are their own, and must not submit the editor */}
      <div className="stack gap-4 ed">
        {tab === 'memory' && existing && <MemoryPage botId={existing.id} />}

        {tab === 'routines' && existing && (
          <>
            <RecoveryPanel setting="routines.recovery" />
            <Sec title={t('Routines')} setting="routines.list">
              <p className="hint">{t('Things this Bot does on a schedule. It does them on its own and tells you the result.')}</p>
              <AddRoutine agentId={existing.id} setting="routines.add" />
              <RoutineList routines={routines.filter((r) => r.agentId === existing.id)} tasks={tasks.filter((t) => t.agentId === existing.id)} />
            </Sec>
            <Jobs botId={existing.id} />
            <Sec title={t('Check-ins')}><p className="hint">{t('This switch covers every Bot. The Proactivity tab sets this Bot\'s own heartbeat.')}</p><ProactiveCheckins saveSettings={patchSettings} /></Sec>
          </>
        )}

        {tab === 'spending' && existing && <BotSpending agentId={existing.id} />}

        {tab === 'computer' && existing && <BotComputers agentId={existing.id} />}

      </div>
    </EditorShell>
  )
}
