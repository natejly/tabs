import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ACT_ON_OWN_CONFIRMATION_COPY, needsActConfirmation, PERMISSION_STEPS, stepOfAutonomy, type CodeEngineView, type CodeRepo, type PermissionStep } from '@boathouse/protocol'
import { errText } from '../api'
import { useApp } from '../context'
import { codeApi } from '../plugins/claude-code/api'
import { askConfirm, Button } from '../ui'
import { Combobox, Select } from '../ui/Select'
import type { OpenItem } from '../lib/stage'
import './newtabcoding.css'

const KEY = 'boathouse.newtab.coding'
const ADD = '__add__'
interface Prefs { repoId?: string; engine?: string; mode?: PermissionStep; models?: Record<string, string> }
const load = (): Prefs => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs } catch { return {} } }
const keep = (p: Prefs): void => { try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* private window: the choices just are not remembered */ } }
const WORKSPACES = [{ value: 'new', label: 'New worktree' }, { value: 'current', label: 'Current checkout' }]
const MODE_OPTS = PERMISSION_STEPS.map((p) => ({ value: p.id, label: p.label }))

/** The New tab's "Coding session" composer (T3 style): project, engine, model, mode and workspace chips under a multi-line box. Enter starts the session through the owner-only start route. */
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

  const addRepo = useCallback(async () => {
    const p = await window.desktop.pickFolder().catch(() => null)
    if (!p) return
    try { const out = await codeApi.addRepo(p); setRepos(out.repos); set({ repoId: out.repoId }); setErr(null) } catch (e) { setErr(errText(e)) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- set only reads state through setPrefs

  const pickMode = async (v: string) => {
    const m = v as PermissionStep
    if (needsActConfirmation(mode, m) && !(await askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' }))) return
    set({ mode: m })
  }
  const can = !!text.trim() && !!repo && !!engine && !busy
  const go = async () => {
    if (!can || !repo || !engine) return
    setBusy(true); setErr(null)
    try {
      const r = await codeApi.start({ repoId: repo.id, engine: engine.id, ...(model ? { model } : {}), ...(!engine.decides ? { mode } : {}), workspace, prompt: text.trim(), ...(withBot !== 'none' ? { botId: withBot } : {}) })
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
  const label = (e: CodeEngineView) => `${e.label}${e.preview ? ' (Preview)' : ''}`
  return (
    <div className="ncs" data-testid="ncs" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onBack() } }}>
      <Combobox label="Project" value={repo?.id ?? ''} placeholder={repos.length ? 'Pick a project…' : 'No project yet'} onChange={(v) => (v === ADD ? void addRepo() : set({ repoId: v }))}
        options={projects} />
      <div className="ncs-card">
        <textarea ref={box} aria-label="Coding request" rows={4} value={text} maxLength={50_000} placeholder="What should it build or fix?" disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go() } }} />
        <div className="ncs-bar">
          <Select className="ncs-chip" label="Engine" value={engine?.id ?? ''} onChange={(v) => set({ engine: v })}
            options={(engines ?? []).map((e) => ({ value: e.id, label: e.ready ? label(e) : `${label(e)} · Set up in Settings`, disabled: !e.ready }))} />
          <Select className="ncs-chip" label="Model" value={model ?? ''} onChange={(v) => engine && set({ models: { ...prefs.models, [engine.id]: v } })}
            options={(engine?.models ?? []).map((m) => ({ value: m.id, label: m.label }))} />
          {engine?.decides
            ? <span className="ncs-decides" data-testid="ncs-decides">Agent decides what to ask</span>
            : <Select className="ncs-chip" label="Mode" value={mode} onChange={(v) => void pickMode(v)} options={MODE_OPTS} />}
          <Select className="ncs-chip" label="Workspace" value={workspace} onChange={(v) => setWorkspace(v as 'new' | 'current')} options={WORKSPACES} />
          <Select className="ncs-chip" label="With" value={withBot} onChange={setWithBot} options={[{ value: 'none', label: 'With: nobody' }, ...agents.filter((a) => a.kind === 'bot').map((a) => ({ value: a.id, label: `With: ${a.name}` }))]} />
          <span className="grow" />
          <Button variant="primary" icon="send" className="ncs-send" aria-label="Start coding session" tip="Start (Enter)" loading={busy} disabled={!can} onClick={() => void go()} />
        </div>
      </div>
      {err && <p className="error-text ncs-err" role="alert">{err}</p>}
    </div>
  )
}
