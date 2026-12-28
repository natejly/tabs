import { modelDisplay } from '../lib/modelDisplay'
import type { Effort, ModelCapsInfo, ProviderInfo } from '@tabs/protocol'
import { useEffect, useId, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { useChatPrefs } from '../lib/chatPrefs'
import { effortStepKey, stepLevel } from '../lib/composerMode'
import { Button, Popover, Tip } from '../ui'
import { Icon } from './icons'
import { ProviderLogo } from './ProviderLogo'
import { RouteMeter } from './PluginSurfaces'
import { groupModels, hostName, modelName, routeOf, useProviders } from './ModelSelect'
import { t } from '../../../shared/i18n'
import { capChips, effortSupported } from '../lib/capChips'
import './modelpicker.css'

/** Neutral monochrome glyphs on the 16px grid (drawn here, not vendor logos). */
const MARK: Record<string, string> = {
  'claude-cli': 'M8 2v12M2.8 5l10.4 6M2.8 11l10.4-6',
  anthropic: 'M8 2v12M2.8 5l10.4 6M2.8 11l10.4-6',
  chatgpt: 'M8 2l5 3v6l-5 3-5-3V5zM8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  openai: 'M8 2l5 3v6l-5 3-5-3V5z',
  fireworks: 'M8 2v3M8 11v3M2 8h3M11 8h3M3.8 3.8l2 2M10.2 10.2l2 2M12.2 3.8l-2 2M5.8 10.2l-2 2',
  local: 'M8 2l5 2.5v7L8 14l-5-2.5v-7zM3 4.5l5 2.5 5-2.5M8 7v7',
  cursor: 'M8 2l5 3v6l-5 3-5-3V5zM3 5l5 3 5-3M8 8v6',
  grok: 'M3 13L13 3M5.5 3H13v7.5',
  custom: 'M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12.5V14.5',
}
const Mark = ({ id, size = 16 }: { id: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
    <path d={MARK[id] ?? MARK.custom} />
  </svg>
)

/** Rail routes whose maker we have a logo for (ProviderLogo resolves these names); others keep their glyph. */
const RAIL_LOGO: Record<string, string> = { 'claude-cli': 'claude', anthropic: 'claude', chatgpt: 'openai', openai: 'openai', grok: 'grok' }
interface Route { key: string; mark: string; title: string; tip: string; pays: string }
const FIXED: Route[] = [
  { key: 'claude-cli', mark: 'claude-cli', get title() { return t('Claude') }, tip: 'Claude plan', pays: 'Claude plan' },
  { key: 'anthropic', mark: 'anthropic', get title() { return t('Anthropic') }, tip: 'Your Anthropic key', pays: 'Your Anthropic key' },
  { key: 'chatgpt', mark: 'chatgpt', get title() { return t('ChatGPT') }, tip: 'ChatGPT plan', pays: 'ChatGPT plan' },
  { key: 'openai', mark: 'openai', get title() { return t('OpenAI') }, tip: 'Your OpenAI key', pays: 'Your OpenAI key' },
  { key: 'fireworks', mark: 'fireworks', get title() { return t('Fireworks') }, tip: 'Your Fireworks key', pays: 'Your Fireworks key' },
  { key: 'cursor', mark: 'cursor', get title() { return t('Cursor') }, tip: 'Cursor CLI', pays: 'Cursor CLI' },
  { key: 'grok', mark: 'grok', get title() { return t('Grok') }, tip: 'Grok CLI', pays: 'Grok CLI' },
  { key: 'local', mark: 'local', get title() { return t('Local') }, tip: 'On the server', pays: 'On the server' }, // named after the server in rowsAndRoutes
]
interface Row { id: string; label: string; route: string; /** A Claude model with a newer one of its family in the list. */ older?: boolean }
/** Provider is named on the rail, so rows drop a leading "Claude " (search still matches the full label). */
const brandless = (label: string) => label.replace(/^Claude\s+/i, '')
const short = (r: Row) => brandless(r.label)
const full = (id: string) => (id && !id.includes(':') ? `anthropic:${id}` : id)

/** Which route a row from groupModels belongs to; availability itself stays groupModels' job. */
function rowsAndRoutes(list: ProviderInfo[], devMode: boolean): { rows: Row[]; routes: Route[] } {
  const older = new Set(list.filter((p) => p.id === 'claude-cli').flatMap((p) => p.models.filter((m) => m.group === 'older').map((m) => m.id)))
  const rows: Row[] = groupModels(list, devMode).flatMap((g) => g.options.map((o): Row => ({ id: o.id, label: o.label, route: routeOf(o), older: older.has(o.id) })))
  const used = new Set(rows.map((r) => r.route))
  const custom = [...used].filter((k) => !FIXED.some((f) => f.key === k)).map((k): Route => {
    const name = list.find((p) => p.id === k)?.name ?? k
    return { key: k, mark: 'custom', title: name, tip: name, pays: `Your ${name} key` }
  })
  const fixed = FIXED.filter((f) => used.has(f.key)).map((f) => (f.key === 'local' ? { ...f, tip: `On ${hostName()}`, pays: `On ${hostName()}` } : f))
  return { rows, routes: [...fixed, ...custom] }
}

/** Does this model take a reasoning effort? The capability data says, for every model (Claude rows resolve to true from the table). While a fetch is in flight the previous answer stays, so the control does not flicker. */
export function useEffortSupport(model: string): boolean {
  const [caps, setCaps] = useState<ModelCapsInfo | null>(null)
  useEffect(() => {
    let live = true
    api.modelCaps(model).then((c) => live && setCaps(c)).catch(() => live && setCaps(null))
    return () => { live = false }
  }, [model])
  return effortSupported(caps)
}

/** The model this chat runs on: its own pick (unless that provider is gone), else the Bot's, else Settings. */
export function useChatModel(agentId: string): string {
  const { agents, settings } = useApp()
  const { prefs } = useChatPrefs(agentId)
  return full((prefs?.usable === false ? '' : prefs?.model) || prefs?.botModel || agents.find((a) => a.id === agentId)?.model || settings.model)
}

/** The "open the model picker" shortcut: Mod+Shift+M is this composer's mode cycle, so it is Mod+Shift+L. */
export const isModelPickerKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

const LEVELS: { id: Effort; label: string; desc: string }[] = [
  { id: 'low', get label() { return t('Low') }, get desc() { return t('Quick answers, little thinking') } },
  { id: 'medium', get label() { return t('Medium') }, get desc() { return t('Balanced') } },
  { id: 'high', get label() { return t('High') }, get desc() { return t('Thinks longest; slowest and costliest') } },
]
/** Older model families sit in a collapsed section; the check is on the id, so a new family is never hidden by accident. The server says which Claude models have a newer one. */
const LEGACY = /(^|[:/\-.])(claude-3|claude-(opus|sonnet|haiku)-4|gpt-4|gpt-3|o1|o3-mini|gemma-2|llama-3)/i
const FAV_KEY = 'boathouse.favModels'
const readFavs = (): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }
const Star = ({ on }: { on: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"><path d="M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.2l-3.7 2.1.8-4.1L2 6.3l4.2-.5z" /></svg>
)

/** How the + menu reaches a control whose chip is hidden. */
export interface ComposerCtl { label: string; open(): void }

/** Chats whose picker was used in this window: their button stays, so a pick of the Bot's own model does not take it away. */
const usedIn = new Set<string>()

type Section = { key: string; title?: string; rows: Row[]; fold?: boolean }

/** Model chip inside the composer: model name and effort. A pick belongs to this chat (the Bot keeps its own model); the Bot's configured model carries the "Default" mark, and one "Reset to Bot default" drops the chat's picks. */
export function ComposerModel({ agentId, quiet, anchor, ctl }: { agentId: string; /** The simple message box: no chip while the chat follows the Bot's own model (a pick for this chat, a model that is gone, or a picker that was used here still shows it). */ quiet?: boolean; /** What the picker opens from while the chip is hidden. */ anchor?: RefObject<HTMLElement | null>; /** Filled in with the current model's name and a way to open the picker. */ ctl?: MutableRefObject<ComposerCtl | null> }) {
  const { agents, settings, devMode } = useApp()
  const { prefs, set, reset } = useChatPrefs(agentId)
  const { list } = useProviders()
  const [open, setOpen] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [route, setRoute] = useState('')
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [err, setErr] = useState('')
  const [olderOpen, setOlderOpen] = useState(false)
  const [favs, setFavs] = useState<string[]>(readFavs)
  const [caps, setCaps] = useState<Record<string, ModelCapsInfo>>({}) // one batch per picker open
  const [lift, setLift] = useState(4) // gap between the trigger and the popover: clears the whole composer, so it never sits on the text field
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()

  const agent = agents.find((a) => a.id === agentId)
  const dead = prefs?.usable === false // this chat's model is on a provider that is no longer connected: turns use the Bot's own
  const defaultId = full(prefs?.botModel || agent?.model || settings.model)
  const current = full((!dead && prefs?.model) || defaultId)
  const { rows, routes } = useMemo(() => rowsAndRoutes(list ?? [], devMode), [list, devMode])
  const curRow = rows.find((r) => r.id === current)
  const cur = routes.find((r) => r.key === curRow?.route)
  const shown = routes.find((r) => r.key === route) ?? routes[0]
  const needle = q.trim().toLowerCase()
  const hasEffort = useEffortSupport(current)
  const effortDef = prefs?.botEffort ?? settings.effort
  const effort = prefs?.effort ?? effortDef
  const lvl = LEVELS.find((l) => l.id === effort) ?? LEVELS[1]!

  // Sections: Favorites (any route), then the selected route's models with older families folded. A search lists every route, flat.
  const sections: Section[] = useMemo(() => {
    if (needle) return [{ key: 'all', rows: rows.filter((r) => r.label.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle)) }]
    const route = rows.filter((r) => r.route === shown?.key)
    const fav = rows.filter((r) => favs.includes(r.id))
    const rest = route.filter((r) => !favs.includes(r.id)) // a starred model is listed once, under Favorites
    const older = rest.filter((r) => (r.older || LEGACY.test(r.id)) && r.id !== current)
    const main = rest.filter((r) => !older.includes(r))
    return [
      ...(fav.length ? [{ key: 'fav', title: t('Favorites'), rows: fav }] : []),
      { key: 'main', title: fav.length ? shown?.title : undefined, rows: main },
      ...(older.length ? [{ key: 'older', title: `Older models (${older.length})`, rows: olderOpen ? older : [], fold: true }] : []),
    ]
  }, [needle, rows, shown, favs, current, olderOpen])
  const visible = sections.flatMap((s) => s.rows.map((r) => ({ r, sec: s.key })))

  useEffect(() => {
    if (!open) return
    let live = true
    api.providerCaps().then((all) => live && setCaps(Object.fromEntries(all.map((c) => [c.model, c])))).catch(() => {})
    return () => { live = false }
  }, [open])
  useEffect(() => { document.getElementById(`${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' }) }, [active, uid, open])

  const toggle = () => {
    if (open) return setOpen(false)
    if (!list) { setWaiting(true); return } // still loading: it opens as soon as the list is in
    if (routes.length === 0) return emit('navigate', 'settings:models') // nothing connected: the picker is a way to connect one
    const r = curRow?.route ?? routes[0]?.key ?? ''
    // Sit above the whole composer: lift by the distance from the trigger to the composer's top edge.
    const box = root.current?.closest('.composer')?.getBoundingClientRect()
    const at = (trigger.current ?? anchor?.current)?.getBoundingClientRect()
    setLift(box && at ? Math.max(4, at.top - box.top + 8) : 4)
    setRoute(r); setQ(''); setErr(''); setOlderOpen(false)
    setActive(0)
    setOpen(true)
  }
  useEffect(() => { if (waiting && list) { setWaiting(false); toggle() } }, [waiting, list]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => setOpen(false) // Popover returns focus to the trigger
  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : 'Could not save the choice')
  // The Bot's own model is stored as no pick, so the chat keeps following the Bot if the Bot's model changes.
  const pick = (id: string) => { usedIn.add(agentId); set({ model: id === defaultId ? null : id }).then(close, fail) } // stays open on failure so the error shows
  const pickEffort = (e: Effort) => { usedIn.add(agentId); set({ effort: e === effortDef ? null : e }).catch(fail) } // stays open: the effort sits beside the list
  const picked = !!prefs?.model || !!prefs?.effort
  const toggleFav = (id: string) => setFavs((cur) => { const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; try { localStorage.setItem(FAV_KEY, JSON.stringify(next)) } catch { /* private window: favorites last for this session */ } return next })
  // Mod+Shift+L opens (or closes) the picker of the composer that has focus; it yields to anything that already took the key, an open dialog or menu, and a composer that is not on screen.
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  useEffect(() => {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform)
    const h = (e: KeyboardEvent) => {
      if (!isModelPickerKey(e, mac) || e.defaultPrevented || e.isComposing) return
      const el = root.current
      if (!el || !el.getClientRects().length) return
      if (document.querySelector('[role="dialog"]:not(.mp-card), [role="menu"], [aria-modal="true"]')) return // a modal or menu is open
      const t = e.target as HTMLElement | null
      const inThisChat = !!t && !!t.closest && (el.closest('.composer')?.contains(t) || t === document.body || !t.closest('input, textarea, [contenteditable="true"], .composer'))
      if (!inThisChat) return // another composer, or another text field, owns the key
      e.preventDefault(); toggleRef.current()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const stepRef = useRef<(d: -1 | 1) => void>(() => {})
  stepRef.current = (d) => { if (hasEffort && !dead) pickEffort(stepLevel(LEVELS.map((l) => l.id), effort, d)) }
  useEffect(() => { // Ctrl+Shift+, / . in this chat's composer, with the same yielding rules as the picker key above
    const h = (e: KeyboardEvent) => {
      const d = effortStepKey(e)
      if (!d || e.defaultPrevented || e.isComposing) return
      const el = root.current
      if (!el || !el.getClientRects().length || document.querySelector('[role="dialog"]:not(.mp-card), [role="menu"], [aria-modal="true"]')) return
      const t = e.target as HTMLElement | null
      if (!t || !(el.closest('.composer')?.contains(t) || t === document.body)) return
      e.preventDefault(); stepRef.current(d)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const pickRoute = (k: string) => { setRoute(k); setQ(''); setActive(0) }

  const said = curRow?.label ?? (list ? modelName(list)(current) : undefined)
  const name = dead ? modelDisplay(prefs?.model ?? '') : said ? brandless(said) : modelDisplay(current) // the row's own words, so the button and the list never disagree
  const tipText = `${dead ? 'Unavailable: ' : ''}${cur?.title ?? 'Model'} · ${name}${hasEffort && !dead ? ` · ${lvl.label}` : ''}${picked ? ' · this chat' : ''}`
  const sub = shown?.pays
  const fullLabel = (r: Row) => r.label

  const hidden = quiet && !dead && !picked && !usedIn.has(agentId)
  if (ctl) ctl.current = { label: `${name}${hasEffort && !dead ? ` · ${lvl.label}` : ''}`, open: toggle }

  return (
    <span className={`mp${hidden ? ' mp-hidden' : ''}`} ref={root}>
      {!hidden && <Tip label={list && routes.length === 0 ? t('Connect a model provider') : dead ? `${name} is no longer connected. This chat uses the Bot's own model.` : tipText} side="top">
        <Button ref={trigger} variant="ghost" size="sm" className={`mp-trigger cshell-txt cshell-model${open ? ' on' : ''}${dead ? ' dead' : ''}`} aria-label={`Model: ${tipText}`} aria-haspopup="dialog" aria-expanded={open} data-effort={hasEffort ? effort : undefined} data-picked={picked || undefined}
          disabled={!list} onClick={toggle}>
          <ProviderLogo model={current} size={14} fallback={<Mark id={cur?.mark ?? 'custom'} size={14} />} />
          <span className="mp-name truncate">{name}</span>
          {dead && <Icon name="warn" size={13} />}
          {hasEffort && !dead && <span className="mp-effort"><span className="mp-effort-word">{lvl.label}</span></span>}
        </Button>
      </Tip>}
      {open && shown && (
        <Popover anchor={hidden && anchor ? anchor : trigger} onClose={close} side="top" align="start" offset={lift} role="dialog" label={t('Choose a model')} className="mp-card">
          <div className="mp-rail" role="group" aria-label={t('Where the model runs')}>
            {routes.map((r) => (
              <Button key={r.key} variant="ghost" className={`mp-route${r.key === shown.key && !needle ? ' on' : ''}`} aria-label={r.tip} aria-pressed={r.key === shown.key} onClick={() => pickRoute(r.key)}><ProviderLogo model={RAIL_LOGO[r.key]} size={16} fallback={<Mark id={r.mark} size={16} />} /><span className="mp-route-name">{r.title}</span></Button>
            ))}
            <span className="spacer" />
            <Button variant="ghost" className="mp-route" aria-label={t('Connect another provider')} onClick={() => { setOpen(false); emit('navigate', 'settings:models') }}><Icon name="plus" size={16} /><span className="mp-route-name">{t('Add')}</span></Button>
          </div>
          <div className="mp-main">
            <div className="mp-head"><strong>{needle ? t('All models') : shown.title}</strong><span className="mp-sub">{needle ? t('Every connected route') : sub}</span></div>
            <input data-autofocus type="search" className="mp-search" placeholder={t('Search models')} aria-label={t('Search models')} role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-activedescendant={visible[active] ? `${uid}-o${active}` : undefined}
              value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (visible.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length) }
                else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); const row = visible[active]; if (row) e.shiftKey ? toggleFav(row.r.id) : pick(row.r.id) } // Shift+Enter stars the highlighted model
              }} />
            <div id={`${uid}-list`} className="mp-list" role="listbox" aria-label={t('Models')}>
              {(() => { let i = -1; return sections.map((s) => (
                <div key={s.key} className="mp-sec" role="group" aria-label={s.title}>
                  {s.title && (s.fold
                    ? <button type="button" className="mp-sec-head fold" aria-expanded={olderOpen} onClick={() => setOlderOpen((o) => !o)}><Icon name="chevron" size={12} />{s.title}</button>
                    : <div className="mp-sec-head">{s.title}</div>)}
                  {s.rows.map((r) => { i++; const k = i; const fav = favs.includes(r.id); const chips = caps[r.id] ? capChips(caps[r.id]!, devMode) : []; const size = chips.find((c) => c.key === 'window'); const notes = chips.filter((c) => c !== size && (devMode || c.state !== 'yes'))
                    const via = needle || s.rows.some((o) => o.route !== r.route && short(o) === short(r)) ? routes.find((x) => x.key === r.route)?.tip : undefined // Favorites mixes providers: whose it is, when the names do not say
                    return (
                    <div key={`${s.key}:${r.id}`} id={`${uid}-o${k}`} role="option" aria-selected={r.id === current} aria-label={`${fullLabel(r)}${via ? `, ${via}` : ''}${fav ? ', favorite' : ''}`} aria-keyshortcuts="Shift+Enter" title={[fullLabel(r), via, size?.tip].filter(Boolean).join(' · ')} className={`mp-opt${k === active ? ' act' : ''}`} onClick={() => pick(r.id)} onPointerMove={() => setActive(k)}>
                      <span className={`mp-radio${r.id === current ? ' on' : ''}`} aria-hidden="true">{r.id === current && <Icon name="check" size={12} />}</span>
                      <span className="mp-opt-text"><span className="mp-opt-name">{short(r)}</span>{via && <span className="mp-via">{via}</span>}{notes.length > 0 && <span className="mp-chips">{notes.map((c) => <span key={c.key} className={`mp-chip ${c.state}`} title={c.tip}>{c.text}</span>)}</span>}</span>
                      {r.id === defaultId && <span className="mp-def">{t('Default')}</span>}
                      {size && <span className="mp-size tnum">{size.text}</span>}
                      <button type="button" className={`mp-star${fav ? ' on' : ''}`} aria-label={`${fav ? 'Remove from' : 'Add to'} favorites: ${short(r)}`} aria-hidden="true" tabIndex={-1} onClick={(e) => { e.stopPropagation(); toggleFav(r.id) }}><Star on={fav} /></button>
                    </div>
                  ) })}
                </div>
              )) })()}
              {visible.length === 0 && !sections.some((s) => s.fold) && <p className="mp-none">{t('No models match.')}</p>}
            </div>
            {err && <p className="mp-err" role="alert">{err}</p>}
            {!needle && shown && <RouteMeter route={shown.key} />}
          </div>
          {hasEffort && (
            <div className="mp-effort-col" role="radiogroup" aria-label={t('Thinking effort')}>
              <div className="mp-col-head">{t('Effort')}</div>
              {LEVELS.map((l) => (
                <Tip key={l.id} label={l.desc}><button type="button" role="radio" aria-checked={l.id === effort} className={`mp-eff-row${l.id === effort ? ' on' : ''}`} onClick={() => pickEffort(l.id)}>
                  <span className="truncate">{l.label}</span>
                  {l.id === effort ? <Icon name="check" size={12} /> : l.id === effortDef ? <span className="mp-def">{t('Default')}</span> : null}
                </button></Tip>
              ))}
            </div>
          )}
          <div className="mp-foot">
            <span>{dead ? t('Not connected: using the Bot\'s model') : picked ? t('Set for this chat') : t('Following the Bot')}</span>
            <Button variant="ghost" size="sm" className="mp-reset" disabled={!picked} onClick={() => { usedIn.add(agentId); reset().then(close, fail) }}>{t('Reset to Bot default')}</Button>
          </div>
        </Popover>
      )}
    </span>
  )
}
