import { engineLabel, type CodeEngineOption, type CodeSession } from '@tabs/protocol'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Icon, type IconName } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { Button, Menu, type MenuEntry } from '../../../ui'
import { tabApi } from './api'
import { modelLabel } from './labels'
import { useApp } from '../../../context'
import { arrangeModels, effortChoices, hasMillion, modelChoices, moveId, useCaps, withContext } from './claude'
import { modelName, rowName, rowOf } from '../modelNames'
import { ModelPicker } from './ModelPicker'
import { providerLocked, type PickerEngine } from './modelPickerModel'
import { openItem } from '../../../lib/stage'
import { codeApi } from '../api'
import { t, localeTag } from '../../../../../shared/i18n'
import { clock } from '../../../lib/timeFormat'

// lazy: PluginSurfaces globs every plugin's surfaces, which node tests importing this file cannot do
const RouteMeter = lazy(async () => ({ default: (await import('../../../components/PluginSurfaces')).RouteMeter }))

export { friendlyModel, modelLabel, modelShown } from './labels'

export const EFFORTS = [{ value: 'low', get label() { return t('Low') } }, { value: 'medium', get label() { return t('Medium') } }, { value: 'high', get label() { return t('High') } }, { value: 'xhigh', get label() { return t('Extra high') } }, { value: 'max', get label() { return t('Max') } }]
const CAN_SWITCH = new Set(['claude-code', 'codex'])
const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
/** Effort as level bars: one to five. */
const effortBars = (e: string): string => { const n = Math.max(EFFORTS.findIndex((x) => x.value === e), 0) + 1; return '▂▃▅▆▇'.slice(0, n).padEnd(5, '·') }
const ENGINE_ICON: Record<string, IconName> = { cursor: 'cube', 'cursor-cli': 'cube' } // the rest read as code; Claude Code and Codex show their maker's logo

/** The session's model chip, at the right of the composer bar (engine mark, model, effort): one compact button, the same size running or idle, that opens a menu of models and efforts. Claude Code and Codex can switch mid-session (Claude at once, Codex on the next turn); another engine shows the model as the same chip without a menu. */
export function ModelChip({ s }: { s: CodeSession }) {
  const eng = s.engine ?? 'claude-code'
  const [models, setModels] = useState<CodeEngineOption['models']>([])
  const [fastOk, setFastOk] = useState(false) // the engine's CLI has a faster speed (CodeEngineOption.fast); otherwise the Speed control is not shown
  const [rail, setRail] = useState<PickerEngine[]>([]) // every coding engine with its sign-in state, read when the picker opens
  const [note, setNote] = useState('') // transient: shown on the chip itself for a moment, so nothing in the header moves
  const [picked, setPicked] = useState('') // what was picked here, until the record catches up
  const effort = picked || s.effort || ''
  const [pickedModel, setPickedModel] = useState<string | null>(null) // shown at once: on a slow (remote) session the switch can take a while to land
  const model = pickedModel ?? s.model
  useEffect(() => { if (pickedModel !== null && s.model === pickedModel) setPickedModel(null) }, [s.model, pickedModel])
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 2000); return () => clearTimeout(t) }, [note])
  const [view, setView] = useState<null | 'menu' | 'model' | 'effort'>(null)
  const open = view === 'menu'
  const setOpen = (o: boolean) => setView(o ? 'menu' : null)
  const [err, setErr] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (CAN_SWITCH.has(eng)) void tabApi.engines().then((r) => { const e = r.engines.find((x) => x.id === eng); setModels(e?.models ?? []); setFastOk(e?.fast === true) }).catch(() => undefined) }, [eng])
  const caps = useCaps(s, open || view === 'model') // the picker opened by its key skips the menu, and still needs the CLI's own list (else it shows the short alias list, no versions):  Claude Code's own model list (with each model's efforts) when it reported one; the engines list otherwise
  const { settings, patchSettings } = useApp()
  const all = modelChoices(eng, eng === 'claude-code' ? caps : null, models) // every model there is: effort lookups and the Favorites and Hide lists use it
  const now = rowOf(all, model)?.id ?? model // the row this session is on: a running session gives the exact id, the list a short name
  const fav = settings.codeModelFavorites ?? [], hid = settings.codeModelHidden ?? []
  const list = arrangeModels(all, { favorites: fav, hidden: hid, custom: settings.codeCustomModels }, now)
  const own = eng === 'acp' ? s.agentOptions ?? [] : [] // what an ACP agent listed for this session
  const switchable = (CAN_SWITCH.has(eng) || own.length > 0) && !!s.live
  const ownText = own.map((o) => o.values.find((v) => v.id === o.current)?.label).filter(Boolean).join(' · ')
  const engine = { id: eng, label: engineLabel(s) }
  const modelText = ownText || modelName(engine, model && model !== 'default' ? { id: model, label: modelLabel(now, list) || model } : undefined, all)
  const bars = settings.codeEffortDisplay === 'bars'
  const effortText = bars && effort ? effortBars(effort) : EFFORTS.find((e) => e.value === effort)?.label
  const text = [modelText, effortText].filter(Boolean).join(' · ')
  const set = async (b: { model?: string; effort?: string; fast?: boolean; ultrathink?: boolean; option?: { id: string; value: string } }) => {
    setNote(''); setErr('')
    if (b.model) setPickedModel(b.model)
    try {
      const r = await tabApi.setModel(s.id, b); setNote(r.applied === 'now' ? 'Applied' : 'Next turn')
      if (b.model) setTimeout(() => setPickedModel((p) => (p === b.model ? null : p)), 5000) // the record is the truth once it has had time to catch up
    } catch (e) { // roll back to what the session has
      setNote('Failed'); setErr(errText(e))
      if (b.model) setPickedModel(null)
      if (b.effort) setPicked('')
    }
  }
  // Two sections, each showing its current value, so neither list has to be read to know where it stands. An unset effort says so (nothing checked) instead of guessing.
  const toggle = (key: 'codeModelFavorites' | 'codeModelHidden', cur: string[], id: string) => void patchSettings({ [key]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] })
  const hiddenNow = arrangeModels(all, { custom: settings.codeCustomModels }).filter((m) => hid.includes(m.id) && m.id !== now)
  const efforts = effortChoices(EFFORTS, now, list)
  const stepEffort = (dir: -1 | 1) => { if (!switchable || !efforts.length) return; const i = efforts.findIndex((e) => e.value === effort); const to = efforts[Math.min(Math.max((i < 0 ? (dir > 0 ? -1 : efforts.length) : i) + dir, 0), efforts.length - 1)]!; setPicked(to.value); void set({ effort: to.value }) }
  useEffect(() => { if (view !== 'model') return; let live = true; void codeApi.engines().then((l) => { if (live) setRail(l.map((e) => ({ id: e.id, label: e.label, ready: e.ready, ...(e.hint ? { hint: e.hint } : {}), models: e.models.map((m) => ({ id: m.id, label: m.label, ...(m.resolved ? { resolved: m.resolved } : {}) })) }))) }).catch(() => undefined); return () => { live = false } }, [view])
  useEffect(() => { // the session tab's keys (keys.ts) reach the chip as events
    const el = btn.current; if (!el) return
    const on = (e: Event) => { const d = (e as CustomEvent<string>).detail; if (!switchable) return; if (own.length) { if (d === 'model' || d === 'effort') setView('menu') } else if (d === 'model' || d === 'effort') setView(d); else if (d === 'effort+') stepEffort(1); else if (d === 'effort-') stepEffort(-1) }
    el.addEventListener('ct-open', on); return () => el.removeEventListener('ct-open', on)
  })
  const effortLabel = EFFORTS.find((e) => e.value === effort)?.label
  const items: MenuEntry[] = own.length ? own.map((o) => ({ label: `${o.name} \u00b7 ${o.values.find((v) => v.id === o.current)?.label ?? o.current}`, sub: o.values.map((v) => ({ label: v.label, checked: v.id === o.current, onSelect: () => void set({ option: { id: o.id, value: v.id } }) })) })) : [
    { label: `Model \u00b7 ${now && now !== 'default' ? modelText : rowName(engine, all.find((m) => m.id === 'default'), all)}`, shortcut: mac ? '⌘⇧K' : 'Ctrl+Shift+K', onSelect: () => setView('model'), keepOpen: true },
    { label: `Effort \u00b7 ${effortLabel ?? 'Default'}`, sub: efforts.map((e) => ({ label: e.label, checked: e.value === effort, onSelect: () => { setPicked(e.value); void set({ effort: e.value }) } })) },
    ...(fastOk ? [{ label: `Speed \u00b7 ${s.fast ? 'Fast' : 'Standard'}`, sub: [{ label: t('Standard'), checked: !s.fast, onSelect: () => void set({ fast: false }) }, { label: eng === 'codex' ? 'Fast (priority tier)' : 'Fast mode', checked: !!s.fast, onSelect: () => void set({ fast: true }) }] }] : []),
    ...(eng === 'claude-code' && model && model !== 'default' ? [{ label: `Context window \u00b7 ${hasMillion(model) ? '1M' : 'Standard'}`, sub: [{ label: t('Standard'), checked: !hasMillion(model), onSelect: () => void set({ model: withContext(model, false) }) }, { label: t('1M tokens'), checked: hasMillion(model), onSelect: () => void set({ model: withContext(model, true) }) }] }] : []),
    ...(eng === 'claude-code' ? [{ label: t('Ultrathink'), checked: !!s.ultrathink, desc: t('Think harder on every message'), onSelect: () => void set({ ultrathink: !s.ultrathink }) }] : []),
    ...(hiddenNow.length ? [{ label: `Hidden models (${hiddenNow.length})`, sub: hiddenNow.map((m) => ({ label: `Show ${m.label}`, onSelect: () => toggle('codeModelHidden', hid, m.id) })) }] : []),
    ...(eng === 'claude-code' || eng === 'codex' ? ['sep' as const, { label: t('Plan usage'), node: <Suspense fallback={null}><RouteMeter route={eng === 'codex' ? 'chatgpt' : 'claude-cli'} /></Suspense> }] : []),
  ]
  return (
    <span className="ct-modelbox">
      <Button ref={btn} variant="ghost" size="sm" className="ct-model cshell-txt cshell-model" data-testid="ct-model" disabled={!switchable} aria-haspopup="menu" aria-expanded={open} aria-label={`Model and effort: ${text || 'default'}${model && model !== 'default' ? ` (${model})` : ''}`} tip={err || (switchable ? (model && model !== 'default' ? `${t('Model and effort')} · ${model}` : t('Model and effort')) : CAN_SWITCH.has(eng) ? t('This session is closed. Resume it to change its model.') : `${engineLabel(s)} cannot switch models mid-session.`)} onClick={() => setOpen(!open)}>
        <ProviderLogo model={model} engine={eng} size={14} fallback={<Icon name={ENGINE_ICON[eng] ?? 'code'} size={14} />} />
        {note ? <span className="truncate">{note}</span> : <><span className="truncate">{modelText}</span>{effortText && <span className="ct-model-eff truncate" data-testid="ct-model-eff">{effortText}</span>}</>}
      </Button>
      {open && <Menu anchor={btn} items={items} label={t('Model and effort')} onClose={() => setOpen(false)} />}
      {view === 'effort' && <Menu anchor={btn} items={efforts.map((e) => ({ label: e.label, checked: e.value === effort, onSelect: () => { setPicked(e.value); void set({ effort: e.value }) } }))} label={t('Effort')} onClose={() => setView(null)} />}
      {view === 'model' && <ModelPicker anchor={btn} current={now || 'default'} models={list.map((m) => ({ id: m.id, label: m.label, fav: fav.includes(m.id), ...('resolved' in m && m.resolved ? { resolved: m.resolved } : {}) }))} engine={eng} engines={rail} canChangeProvider={!providerLocked(s)} onPick={(id) => void set({ model: id })} onPickOther={(engine, model) => void tabApi.continueOn(s.id, engine as never, model === 'default' ? undefined : model).then((r) => openItem({ kind: 'code', ref: r.sessionId, botId: s.agentId, title: s.title }, {})).catch((e) => { setNote('Failed'); setErr(errText(e)) })} onClose={() => setView(null)}
        onFavorite={(id) => toggle('codeModelFavorites', fav, id)} onMove={(id, d) => void patchSettings({ codeModelFavorites: moveId(fav, id, d) })} onHide={(id) => toggle('codeModelHidden', hid, id)} />}
      {s.usingFallback && <span className="ct-fallback" role="status">{s.usingFallback.until ? t('Out of usage until {time}. Using {model}.', { time: clock(s.usingFallback.until, { hour: 'numeric', minute: '2-digit' }), model: modelText }) : t('Out of usage. Using {model}.', { model: modelText })} <Button variant="ghost" className="ct-fallback-use" onClick={() => void set({ model: s.usingFallback!.from })}>{t('Use {v0}', { v0: s.usingFallback.from === 'default' ? 'default' : modelLabel(s.usingFallback.from, all) || s.usingFallback.from })}</Button></span>}
      <span className="sr-only" role="status">{note}</span>
    </span>
  )
}
