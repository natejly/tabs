import type { ModelCapsInfo, ProviderInfo } from '@boathouse/protocol'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { useChatPrefs } from '../lib/chatPrefs'
import { Button, Popover, Tip } from '../ui'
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
/** Provider is named on the rail, so rows drop a leading "Claude " (search still matches the full label). */
const short = (r: Row) => r.label.replace(/^Claude\s+/i, '')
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

/** Does this model take a reasoning effort? Anthropic and the Claude plan always send it; the rest follow the capability data. Shared by the model and effort chips. */
export function useEffortSupport(model: string): boolean {
  const [caps, setCaps] = useState<ModelCapsInfo | null>(null)
  const always = model.startsWith('anthropic:') || model.startsWith('claude-cli:')
  useEffect(() => {
    if (always) { setCaps(null); return }
    let live = true
    api.modelCaps(model).then((c) => live && setCaps(c)).catch(() => live && setCaps(null))
    return () => { live = false }
  }, [model, always])
  return always || !!caps?.reasoning
}

/** The model this chat runs on: its own pick, else the Bot's, else Settings. */
export function useChatModel(agentId: string): string {
  const { agents, settings } = useApp()
  const { prefs } = useChatPrefs(agentId)
  return full(prefs?.model || prefs?.botModel || agents.find((a) => a.id === agentId)?.model || settings.model)
}

/** The "open the model picker" shortcut: T3's is Mod+Shift+M, which is this composer's mode cycle, so Mod+Shift+L. */
export const isModelPickerKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** Model chip under the composer. A pick belongs to this chat (the Bot keeps its own model); the Bot's configured model carries the "default" mark, and "Reset to Bot default" drops the pick. */
export function ComposerModel({ agentId }: { agentId: string }) {
  const { agents, settings, devMode } = useApp()
  const { prefs, set, reset } = useChatPrefs(agentId)
  const { list } = useProviders()
  const [open, setOpen] = useState(false)
  const [route, setRoute] = useState('')
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [err, setErr] = useState('')
  const [lift, setLift] = useState(4) // gap between the trigger and the popover: clears the whole composer, so it never sits on the text field
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()

  const agent = agents.find((a) => a.id === agentId)
  const defaultId = full(prefs?.botModel || agent?.model || settings.model)
  const current = full(prefs?.model || defaultId)
  const { rows, routes } = useMemo(() => rowsAndRoutes(list ?? [], devMode), [list, devMode])
  const curRow = rows.find((r) => r.id === current)
  const cur = routes.find((r) => r.key === curRow?.route)
  const shown = routes.find((r) => r.key === route) ?? routes[0]
  // Typing searches every route (a model is easier to find than its route); no query shows the selected route.
  const needle = q.trim().toLowerCase()
  const visible = needle ? rows.filter((r) => r.label.toLowerCase().includes(needle)) : rows.filter((r) => r.route === shown?.key)

  useEffect(() => { document.getElementById(`${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' }) }, [active, uid, open])

  const toggle = () => {
    if (open) return setOpen(false)
    if (routes.length === 0) return emit('navigate', 'settings:models') // nothing connected: the picker is a way to connect one
    const r = curRow?.route ?? routes[0]?.key ?? ''
    // Sit above the whole composer (not the footer row): lift by the distance from the trigger to the composer's top edge.
    const box = root.current?.closest('.composer-meta')?.parentElement?.querySelector('.composer')?.getBoundingClientRect()
    const at = trigger.current?.getBoundingClientRect()
    setLift(box && at ? Math.max(4, at.top - box.top + 8) : 4)
    setRoute(r); setQ(''); setErr('')
    setActive(Math.max(0, rows.filter((x) => x.route === r).findIndex((x) => x.id === current)))
    setOpen(true)
  }
  const close = () => setOpen(false) // Popover returns focus to the trigger
  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : 'Could not change the model')
  // The Bot's own model is stored as no pick, so the chat keeps following the Bot if the Bot's model changes.
  const pick = (id: string) => { set({ model: id === defaultId ? null : id }).catch(fail); close() }
  const picked = !!prefs?.model
  // Mod+Shift+L from anywhere in this chat opens (or closes) the picker; it skips a composer that is not on screen.
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  useEffect(() => {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform)
    const h = (e: KeyboardEvent) => { if (isModelPickerKey(e, mac) && !e.isComposing && root.current && root.current.getClientRects().length) { e.preventDefault(); toggleRef.current() } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const pickRoute = (k: string) => { setRoute(k); setQ(''); setActive(Math.max(0, rows.filter((x) => x.route === k).findIndex((x) => x.id === current))) }

  const name = (list && (curRow?.label ?? modelName(list)(current))) || current.slice(current.indexOf(':') + 1)
  const tipText = `${cur?.title ?? 'Model'} · ${name}${picked ? ' · this chat' : ''}`
  const sub = shown?.pays

  return (
    <span className="mp" ref={root}>
      <Tip label={tipText} side="top">
        <Button ref={trigger} variant="ghost" size="sm" className={`mp-trigger${open ? ' on' : ''}${picked ? ' picked' : ''}`} data-picked={picked || undefined} aria-label={`Model: ${tipText}`} aria-haspopup="dialog" aria-expanded={open}
          disabled={!list} title={list && routes.length === 0 ? 'Connect a model provider' : undefined} onClick={toggle}>
          <ProviderLogo model={current} size={14} fallback={<Mark id={cur?.mark ?? 'custom'} size={14} />} />
          <span className="mp-name truncate">{name}</span>
        </Button>
      </Tip>
      {open && shown && (
        <Popover anchor={trigger} onClose={close} side="top" align="end" offset={lift} role="dialog" label="Choose a model" className="mp-card">
          <div className="mp-rail" role="group" aria-label="Where the model runs">
            {routes.map((r) => (
              <Button key={r.key} variant="ghost" className={`mp-route${r.key === shown.key && !needle ? ' on' : ''}`} aria-label={r.tip} aria-pressed={r.key === shown.key} onClick={() => pickRoute(r.key)}><ProviderLogo model={RAIL_LOGO[r.key]} size={16} fallback={<Mark id={r.mark} size={16} />} /><span className="mp-route-name">{r.title}</span></Button>
            ))}
            <span className="spacer" />
            <Button variant="ghost" className="mp-route" aria-label="Connect another provider" onClick={() => { setOpen(false); emit('navigate', 'settings:models') }}><Icon name="plus" size={16} /><span className="mp-route-name">Add</span></Button>
          </div>
          <div className="mp-main">
            <div className="mp-head"><strong>{needle ? 'All models' : shown.title}</strong><span className="mp-sub">{needle ? 'Every connected route' : sub}</span></div>
            <input data-autofocus type="search" className="mp-search" placeholder="Search models" aria-label="Search models" role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-activedescendant={visible[active] ? `${uid}-o${active}` : undefined}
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
            <div className="mp-foot">
              <span>{picked ? 'Set for this chat' : 'Following the Bot'}</span>
              <Button variant="ghost" size="sm" className="mp-reset" disabled={!picked && !prefs?.effort} onClick={() => { reset().catch(fail); close() }}>Reset to Bot default</Button>
            </div>
          </div>
        </Popover>
      )}
    </span>
  )
}
