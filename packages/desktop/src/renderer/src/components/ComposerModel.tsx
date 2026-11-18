import type { Effort, ModelCapsInfo, ProviderInfo } from '@boathouse/protocol'
import { createPortal } from 'react-dom'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { Tip } from '../ui'
import { Icon } from './icons'
import { ProviderLogo } from './ProviderLogo'
import { groupModels, modelName, useProviders } from './ModelSelect'
import './modelpicker.css'

/** Neutral monochrome glyphs on the 16px grid (drawn here, not vendor logos). */
const MARK: Record<string, string> = {
  'claude-cli': 'M8 2v12M2.8 5l10.4 6M2.8 11l10.4-6',
  opencode: 'M2.5 5.5 6 8l-3.5 2.5M8 11h5.5',
  anthropic: 'M3 13 8 3l5 10M5.3 9.5h5.4',
  chatgpt: 'M8 2l5 3v6l-5 3-5-3V5zM8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  openai: 'M8 2l5 3v6l-5 3-5-3V5z',
  fireworks: 'M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2 2M10.2 10.2l2 2M12.2 3.8l-2 2M5.8 10.2l-2 2',
  local: 'M8 2l5 2.5v7L8 14l-5-2.5v-7zM3 4.5l5 2.5 5-2.5M8 7v7',
  custom: 'M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12.5V14.5',
}
const Mark = ({ id, size = 16 }: { id: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
    <path d={MARK[id] ?? MARK.custom} />
  </svg>
)

/** Rail routes whose maker we have a logo for (ProviderLogo resolves these names); others keep their glyph. */
const RAIL_LOGO: Record<string, string> = { 'claude-cli': 'claude', anthropic: 'claude', chatgpt: 'openai', openai: 'openai' }
interface Route { key: string; mark: string; title: string; tip: string; pays: string }
const FIXED: Route[] = [
  { key: 'claude-cli', mark: 'claude-cli', title: 'Claude', tip: 'Claude plan', pays: 'Claude plan' },
  { key: 'opencode', mark: 'opencode', title: 'OpenCode', tip: 'Your OpenCode sign-in', pays: 'OpenCode' },
  { key: 'anthropic', mark: 'anthropic', title: 'Anthropic', tip: 'Your Anthropic key', pays: 'Your Anthropic key' },
  { key: 'chatgpt', mark: 'chatgpt', title: 'ChatGPT', tip: 'ChatGPT plan', pays: 'ChatGPT plan' },
  { key: 'openai', mark: 'openai', title: 'OpenAI', tip: 'Your OpenAI key', pays: 'Your OpenAI key' },
  { key: 'fireworks', mark: 'fireworks', title: 'Fireworks', tip: 'Your Fireworks key', pays: 'Your Fireworks key' },
  { key: 'local', mark: 'local', title: 'Local', tip: 'On this Mac', pays: 'On this Mac' },
]
interface Row { id: string; label: string; route: string }
const EFFORTS: Effort[] = ['low', 'medium', 'high']
/** Provider is named on the rail, so rows drop a leading "Claude " (search still matches the full label). */
const short = (r: Row) => r.label.replace(/^Claude\s+/i, '')
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)
const full = (id: string) => (id && !id.includes(':') ? `anthropic:${id}` : id)

/** Which route a row from groupModels belongs to; availability itself stays groupModels' job. */
function rowsAndRoutes(list: ProviderInfo[], devMode: boolean): { rows: Row[]; routes: Route[] } {
  const rows: Row[] = groupModels(list, devMode).flatMap((g) => g.options.map((o): Row => {
    const prefix = o.id.slice(0, o.id.indexOf(':'))
    const route = o.tag === 'Claude plan' ? 'claude-cli' : o.tag === 'OpenCode' ? 'opencode' : o.tag === 'ChatGPT plan' ? 'chatgpt' : o.tag === 'On this Mac' ? 'local' : prefix
    return { id: o.id, label: o.label, route }
  }))
  const used = new Set(rows.map((r) => r.route))
  const custom = [...used].filter((k) => !FIXED.some((f) => f.key === k)).map((k): Route => {
    const name = list.find((p) => p.id === k)?.name ?? k
    return { key: k, mark: 'custom', title: name, tip: name, pays: `Your ${name} key` }
  })
  return { rows, routes: [...FIXED.filter((f) => used.has(f.key)), ...custom] }
}

/** Model picker under the composer: sets the Bot's model (what the composer's Model select used to set). Effort is the global Settings value. */
export function ComposerModel({ agentId }: { agentId: string }) {
  const { agents, settings, devMode, refreshAgents, patchSettings } = useApp()
  const { list } = useProviders()
  const [open, setOpen] = useState(false)
  const [route, setRoute] = useState('')
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [err, setErr] = useState('')
  const [at, setAt] = useState<{ bottom: number; right: number } | null>(null)
  const [caps, setCaps] = useState<ModelCapsInfo | null>(null)
  const root = useRef<HTMLSpanElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const uid = useId()

  const agent = agents.find((a) => a.id === agentId)
  const defaultId = full(settings.model)
  const current = full(agent?.model || settings.model)
  const { rows, routes } = useMemo(() => rowsAndRoutes(list ?? [], devMode), [list, devMode])
  const curRow = rows.find((r) => r.id === current)
  const cur = routes.find((r) => r.key === curRow?.route)
  const shown = routes.find((r) => r.key === route) ?? routes[0]
  // Typing searches every route (a model is easier to find than its route); no query shows the selected route.
  const needle = q.trim().toLowerCase()
  const visible = needle ? rows.filter((r) => r.label.toLowerCase().includes(needle)) : rows.filter((r) => r.route === shown?.key)

  // Effort applies when the model takes it: Anthropic and the Claude plan always send it; the rest follow the capability data.
  const alwaysEffort = current.startsWith('anthropic:') || current.startsWith('claude-cli:')
  useEffect(() => {
    if (alwaysEffort) { setCaps(null); return }
    let live = true
    api.modelCaps(current).then((c) => live && setCaps(c)).catch(() => live && setCaps(null))
    return () => { live = false }
  }, [current, alwaysEffort])
  const hasEffort = alwaysEffort || !!caps?.reasoning

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false) }
    // Esc closes from anywhere (focus may be on the trigger or a row, not the search box); outside click and a resize close it too.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
    const shut = () => setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    window.addEventListener('resize', shut)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); window.removeEventListener('resize', shut) }
  }, [open])
  useEffect(() => { if (open) search.current?.focus() }, [open])
  useEffect(() => { document.getElementById(`${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' }) }, [active, uid, open])

  const toggle = () => {
    if (open) return setOpen(false)
    if (routes.length === 0) return emit('navigate', 'settings:models') // nothing connected: the picker is a way to connect one
    const r = curRow?.route ?? routes[0]?.key ?? ''
    // Anchor above the whole composer (not the footer row), so the popover never sits on the text field.
    const box = (root.current?.closest('.composer-meta')?.parentElement?.querySelector('.composer') ?? root.current)?.getBoundingClientRect()
    if (box) setAt({ bottom: window.innerHeight - box.top + 8, right: Math.max(8, window.innerWidth - box.right) })
    setRoute(r); setQ(''); setErr('')
    setActive(Math.max(0, rows.filter((x) => x.route === r).findIndex((x) => x.id === current)))
    setOpen(true)
  }
  const close = () => { setOpen(false); root.current?.querySelector<HTMLElement>('.mp-trigger')?.focus() } // Tip owns the trigger's ref, so find it by class
  const pick = (id: string) => {
    // The global default is stored as '' so the Bot keeps following it.
    api.updateAgent(agentId, { model: id === defaultId ? '' : id }).then(() => refreshAgents()).catch((e) => setErr(e instanceof Error ? e.message : 'Could not change the model'))
    close()
  }
  const pickRoute = (k: string) => { setRoute(k); setQ(''); setActive(Math.max(0, rows.filter((x) => x.route === k).findIndex((x) => x.id === current))) }

  const name = (list && (curRow?.label ?? modelName(list)(current))) || current.slice(current.indexOf(':') + 1)
  const effortLabel = hasEffort ? ` · ${cap(settings.effort)}` : ''
  const tipText = `${cur?.title ?? 'Model'} · ${name}${effortLabel}`
  const sub = shown?.pays

  return (
    <span className="mp" ref={root}>
      <Tip label={tipText} side="top">
        <button type="button" className={`mp-trigger${open ? ' on' : ''}`} aria-label={`Model: ${tipText}`} aria-haspopup="dialog" aria-expanded={open}
          disabled={!list} title={list && routes.length === 0 ? 'Connect a model provider' : undefined} onClick={toggle}>
          <ProviderLogo model={current} size={14} fallback={<Mark id={cur?.mark ?? 'custom'} size={14} />} />
          <span className="mp-name truncate">{name}</span>
          {hasEffort && <span className="mp-effort">{cap(settings.effort)}</span>}
        </button>
      </Tip>
      {open && shown && createPortal(
        <div ref={pop} className="mp-pop" role="dialog" aria-label="Choose a model" style={at ?? undefined} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
          <div className="mp-rail" role="group" aria-label="Where the model runs">
            {routes.map((r) => (
              <button key={r.key} type="button" className={`mp-route${r.key === shown.key && !needle ? ' on' : ''}`} title={r.tip} aria-label={r.tip} aria-pressed={r.key === shown.key} onClick={() => pickRoute(r.key)}><ProviderLogo model={RAIL_LOGO[r.key]} size={16} fallback={<Mark id={r.mark} size={16} />} /><span className="mp-route-name">{r.title}</span></button>
            ))}
            <span className="spacer" />
            <button type="button" className="mp-route" title="Connect another provider" aria-label="Connect another provider" onClick={() => { setOpen(false); emit('navigate', 'settings:models') }}><Icon name="plus" size={16} /><span className="mp-route-name">Add</span></button>
          </div>
          <div className="mp-main">
            <div className="mp-head"><strong>{needle ? 'All models' : shown.title}</strong><span className="mp-sub">{needle ? 'Every connected route' : sub}</span></div>
            <input ref={search} type="search" className="mp-search" placeholder="Search models" aria-label="Search models" role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-activedescendant={visible[active] ? `${uid}-o${active}` : undefined}
              value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (visible.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length) }
                else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (visible[active]) pick(visible[active]!.id) }
              }} />
            <div id={`${uid}-list`} className="mp-list" role="listbox" aria-label="Models">
              {visible.map((r, i) => (
                <div key={r.id} id={`${uid}-o${i}`} role="option" aria-selected={r.id === current} className={`mp-opt${i === active ? ' act' : ''}`} onClick={() => pick(r.id)} onPointerMove={() => setActive(i)}>
                  <span className={`mp-radio${r.id === current ? ' on' : ''}`} aria-hidden="true">{r.id === current && <Icon name="check" size={12} />}</span>
                  <span className="truncate">{short(r)}</span>
                  {r.id === defaultId && <span className="mp-pill">default</span>}
                  {needle && <span className="mp-via">{routes.find((x) => x.key === r.route)?.tip}</span>}
                </div>
              ))}
              {visible.length === 0 && <p className="mp-none">No models match.</p>}
            </div>
            {err && <p className="mp-err" role="alert">{err}</p>}
            {hasEffort && (
              <div className="mp-foot">
                <label htmlFor={`${uid}-eff`} title="Applies to every Bot">Effort</label>
                <select id={`${uid}-eff`} value={settings.effort} onChange={(e) => void patchSettings({ effort: e.target.value as Effort })}>
                  {EFFORTS.map((x) => <option key={x} value={x}>{cap(x)}</option>)}
                </select>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </span>
  )
}
