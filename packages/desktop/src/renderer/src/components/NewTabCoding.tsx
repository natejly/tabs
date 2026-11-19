import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ACT_ON_OWN_CONFIRMATION_COPY, decidesSentence, needsActConfirmation, stepOfAutonomy, type CodeEngineView, type CodeRepo, type PermissionStep } from '@boathouse/protocol'
import { errText } from '../api'
import { useApp } from '../context'
import { LEVEL_ITEMS, MODE_LABEL } from '../lib/composerMode'
import { codeApi } from '../plugins/claude-code/api'
import { askConfirm, Button, Popover, Tip } from '../ui'
import { Menu, type MenuEntry } from '../ui/Menu'
import { Combobox, Select } from '../ui/Select'
import { Icon } from './icons'
import type { OpenItem } from '../lib/stage'
import './modelpicker.css'
import './newtabcoding.css'

const KEY = 'boathouse.newtab.coding'
const ADD = '__add__'
interface Prefs { repoId?: string; engine?: string; mode?: PermissionStep; models?: Record<string, string> }
// "Act on its own" is never remembered: every start that wants it asks again, it is not something a stale click carries over.
const load = (): Prefs => { try { const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs; return p.mode === 'act' ? { ...p, mode: undefined } : p } catch { return {} } }
const keep = (p: Prefs): void => { try { localStorage.setItem(KEY, JSON.stringify(p.mode === 'act' ? { ...p, mode: undefined } : p)) } catch { /* private window: the choices just are not remembered */ } }
const WORKSPACES = [{ value: 'new', label: 'New worktree' }, { value: 'current', label: 'Current checkout' }]

/** Engine rail + model list in the chat composer's picker card (modelpicker.css): the rail is the engines, only ready ones can be picked. */
function EnginePicker({ engines, engine, model, onPick }: { engines: CodeEngineView[]; engine: CodeEngineView; model: string | undefined; onPick(engine: string, model: string): void }) {
  const [open, setOpen] = useState(false)
  const [rail, setRail] = useState(engine.id)
  const [q, setQ] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()
  const shown = engines.find((e) => e.id === rail) ?? engine
  const needle = q.trim().toLowerCase()
  const rows = shown.models.filter((m) => !needle || m.label.toLowerCase().includes(needle))
  const cur = engine.models.find((m) => m.id === model)
  const toggle = () => { setRail(engine.id); setQ(''); setOpen((o) => !o) }
  const pick = (e: CodeEngineView, id: string) => { onPick(e.id, id); setOpen(false) }
  const label = `${engine.label}${engine.preview ? ' (Preview)' : ''} · ${cur?.label ?? 'Default'}`
  return (
    <span className="mp">
      <Tip label={label} side="top">
        <Button ref={trigger} variant="ghost" size="sm" className={`mp-trigger composer-chip ncs-engine${open ? ' on' : ''}`} aria-label={`Engine and model: ${label}`} aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
          <Icon name="code" size={14} />
          <span className="ncs-eng truncate">{engine.label}</span>
          <span className="mp-name truncate">{cur?.label ?? 'Default'}</span>
        </Button>
      </Tip>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} side="bottom" align="start" role="dialog" label="Choose an engine and model" className="mp-card">
          <div className="mp-rail" role="group" aria-label="Coding engine">
            {engines.map((e) => (
              <Tip key={e.id} label={e.ready ? e.label : `${e.hint ?? 'Not set up'} Set up in Settings.`} side="right">
                <Button variant="ghost" className={`mp-route${e.id === shown.id ? ' on' : ''}`} aria-label={e.ready ? e.label : `${e.label}, set up in Settings`} aria-pressed={e.id === shown.id} aria-disabled={!e.ready || undefined}
                  onClick={() => { if (e.ready) { setRail(e.id); setQ('') } }}>
                  <Icon name="code" size={16} /><span className="mp-route-name">{e.label}</span>{e.preview && <span className="mp-def">Preview</span>}
                </Button>
              </Tip>
            ))}
          </div>
          <div className="mp-main">
            <div className="mp-head"><strong>{shown.label}</strong><span className="mp-sub">{shown.ready ? (shown.decides ? decidesSentence(shown.label) : 'Models') : `${shown.hint ?? 'Not set up'} Set up in Settings.`}</span></div>
            {shown.models.length > 6 && <input data-autofocus type="search" className="mp-search" placeholder="Search models" aria-label="Search models" value={q} onChange={(e) => setQ(e.target.value)} />}
            <div id={`${uid}-list`} className="mp-list" role="listbox" aria-label="Models">
              {rows.map((m) => (
                <div key={m.id} role="option" aria-selected={shown.id === engine.id && m.id === model} className="mp-opt" tabIndex={0} onClick={() => pick(shown, m.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(shown, m.id) } }}>
                  <span className={`mp-radio${shown.id === engine.id && m.id === model ? ' on' : ''}`} aria-hidden="true">{shown.id === engine.id && m.id === model && <Icon name="check" size={12} />}</span>
                  <span className="mp-opt-name">{m.label}</span>{m.isDefault && <span className="mp-def">Default</span>}
                </div>
              ))}
              {!rows.length && <p className="mp-none">{shown.ready ? 'No models match.' : 'Not ready.'}</p>}
            </div>
          </div>
          <div className="mp-foot"><span>Set for this session</span></div>
        </Popover>
      )}
    </span>
  )
}

/** The mode chip in the chat composer's look (folds into "…" when narrow); only the three levels, since Skip and Plan first are the chat's. */
function ModeChip({ mode, onMode }: { mode: PermissionStep; onMode(m: PermissionStep): void }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLElement | null>(null)
  const label = MODE_LABEL[mode]
  const from = (e: { currentTarget: HTMLElement }) => { anchor.current = e.currentTarget; setOpen((o) => !o) }
  const items: MenuEntry[] = LEVEL_ITEMS.map((l): MenuEntry => ({ label: l.label, desc: l.desc, checked: mode === l.id, onSelect: () => onMode(l.id) }))
  return (
    <>
      <Button variant="ghost" size="sm" className={`mode-chip composer-chip${open ? ' on' : ''}`} aria-label={`Mode: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={from}><Icon name="lock" size={14} /><span className="mode-text">{label}</span></Button>
      <Button variant="ghost" size="sm" className={`mode-more composer-chip${open ? ' on' : ''}`} aria-label={`More: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={from}><Icon name="moreH" size={14} /></Button>
      {open && <Menu anchor={anchor as React.RefObject<HTMLElement>} side="bottom" align="start" label="Permission mode" items={items} onClose={() => setOpen(false)} />}
    </>
  )
}

/** The New tab's "Coding session" composer (T3 style, in the chat composer's card): project, then the box with engine+model and mode chips and Send, then workspace and "With" under it. Enter starts the session through the owner-only start route. */
export function NewTabCoding({ onStarted, onBack }: { onStarted(item: OpenItem): void; onBack(): void }) {
  const { settings, navigate, agents } = useApp()
  const [repos, setRepos] = useState<CodeRepo[] | null>(null)
  const [engines, setEngines] = useState<CodeEngineView[] | null>(null)
  const [prefs, setPrefs] = useState<Prefs>(load)
  const [workspace, setWorkspace] = useState<'new' | 'current'>('new')
  const [withBot, setWithBot] = useState('none') // "With: <Bot>": nobody unless the owner picks one; not remembered
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    let dead = false
    void codeApi.config().then((c) => { if (!dead) setRepos(c.repos) }).catch((e) => { if (!dead) { setRepos([]); setErr(errText(e)) } })
    void codeApi.engines().then((e) => { if (!dead) setEngines(e) }).catch((e) => { if (!dead) { setEngines([]); setErr(errText(e)) } })
    return () => { dead = true }
  }, [])
  useEffect(() => { if (repos && engines) box.current?.focus() }, [repos, engines])

  const ready = useMemo(() => (engines ?? []).filter((e) => e.ready), [engines])
  const repo = repos?.find((r) => r.id === prefs.repoId) ?? repos?.[0]
  const engine = ready.find((e) => e.id === prefs.engine) ?? ready[0]
  const lastModel = engine ? prefs.models?.[engine.id] : undefined
  const model = engine ? (engine.models.find((m) => m.id === lastModel) ?? engine.models.find((m) => m.isDefault) ?? engine.models[0])?.id : undefined
  const mode: PermissionStep = prefs.mode ?? stepOfAutonomy(settings.autonomy)
  const set = (p: Partial<Prefs>) => setPrefs((c) => { const n = { ...c, ...p }; keep(n); return n })
  const home = agents.find((a) => a.isMain) ?? agents.find((a) => a.kind === 'bot')

  const addRepo = useCallback(async () => {
    const p = await window.desktop.pickFolder().catch(() => null)
    if (!p) return
    try { const out = await codeApi.addRepo(p); setRepos(out.repos); set({ repoId: out.repoId }); setErr(null) } catch (e) { setErr(errText(e)) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- set only reads state through setPrefs

  const pickMode = async (m: PermissionStep) => {
    if (needsActConfirmation(mode, m) && !(await askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' }))) return
    set({ mode: m })
  }
  const can = !!text.trim() && !!repo && !!engine && !busy
  const go = async (confirm = false) => {
    if (!can || !repo || !engine) return
    setBusy(true); setErr(null)
    try {
      const r = await codeApi.start({ repoId: repo.id, engine: engine.id, ...(model ? { model } : {}), ...(!engine.decides ? { mode } : {}), workspace, prompt: text.trim(), ...(withBot !== 'none' ? { botId: withBot } : {}), ...(confirm ? { confirm } : {}) })
      set({ repoId: repo.id, engine: engine.id, mode: engine.decides ? prefs.mode : mode, models: { ...prefs.models, ...(model ? { [engine.id]: model } : {}) } })
      onStarted({ kind: 'code', ref: r.id, botId: r.agentId, title: r.title })
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }

  if (!repos || !engines) return <p className="ncs-note" role="status">Checking your coding engines…</p>
  if (!ready.length) return (
    <div className="ncs-empty" data-testid="ncs-empty">
      <p>Set up Claude Code or Codex in Settings → Models</p>
      <Button onClick={() => navigate('settings:models')}>Open Settings</Button>
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
  const projects: { value: string; label: string }[] = [...repos.map((r) => ({ value: r.id, label: r.label })), { value: ADD, label: 'Add a repo…' }]
  const bots = agents.filter((a) => a.kind === 'bot' && a.id !== home?.id)
  const lowMem = !!err && /start anyway/.test(err)
  return (
    <div className="ncs" data-testid="ncs" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onBack() } }}>
      <Combobox label="Project" value={repo?.id ?? ''} placeholder={repos.length ? 'Pick a project…' : 'No project yet'} onChange={(v) => (v === ADD ? void addRepo() : set({ repoId: v }))} options={projects} />
      <div className="ncs-card">
        <textarea ref={box} aria-label="Coding request" rows={3} value={text} maxLength={50_000} placeholder="What should it build or fix?" disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go() } }} />
        {engine?.decides && workspace === 'current' && <p className="ncs-warn" role="status" data-testid="ncs-warn"><Icon name="warn" size={14} />{decidesSentence(engine.label)} This runs in your current checkout.</p>}
        <div className="ncs-bar">
          {engine && <EnginePicker engines={engines} engine={engine} model={model} onPick={(e, m) => set({ engine: e, models: { ...prefs.models, [e]: m } })} />}
          {engine?.decides
            ? <Tip label={decidesSentence(engine.label)} side="top"><Button variant="ghost" size="sm" className="composer-chip ncs-decides" data-testid="ncs-decides" aria-label="Agent decides what to ask"><Icon name="lock" size={14} /><span className="mode-text">Agent decides</span></Button></Tip>
            : <ModeChip mode={mode} onMode={(m) => void pickMode(m)} />}
          <Button variant="primary" icon="send" className="ncs-send" aria-label="Start coding session" tip="Start (Enter)" loading={busy} disabled={!can} onClick={() => void go()} />
        </div>
      </div>
      <div className="ncs-sub">
        <Select className="ncs-sel" label="Workspace" value={workspace} onChange={(v) => setWorkspace(v as 'new' | 'current')} options={WORKSPACES} />
        <Select className="ncs-sel" label="With" value={withBot} onChange={setWithBot} options={[{ value: 'none', label: 'With: nobody' }, ...bots.map((a) => ({ value: a.id, label: `With: ${a.name}` }))]} />
      </div>
      {home && <p className="ncs-home">Approvals follow the mode you picked; cards appear in {home.name}'s chat.</p>}
      {err && <p className="error-text ncs-err" role="alert">{err}{lowMem && <> <Button size="sm" onClick={() => void go(true)}>Start anyway</Button></>}</p>}
    </div>
  )
}
