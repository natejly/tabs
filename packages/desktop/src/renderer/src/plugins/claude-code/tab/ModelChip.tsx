import { engineLabel, type CodeEngineOption, type CodeSession } from '@boathouse/protocol'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Icon, type IconName } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { Button, Menu, type MenuEntry } from '../../../ui'
import { tabApi } from './api'
import { modelLabel } from './labels'
import { effortChoices, modelChoices, useCaps } from './claude'

// lazy: PluginSurfaces globs every plugin's surfaces, which node tests importing this file cannot do
const RouteMeter = lazy(async () => ({ default: (await import('../../../components/PluginSurfaces')).RouteMeter }))

export { friendlyModel, modelLabel, modelShown } from './labels'

export const EFFORTS = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra high' }, { value: 'max', label: 'Max' }]
const CAN_SWITCH = new Set(['claude-code', 'codex'])
const ENGINE_ICON: Record<string, IconName> = { cursor: 'cube' } // the rest read as code; Claude Code and Codex show their maker's logo

/** The session's model chip, at the right of the composer bar (engine mark, model, effort): one compact button, the same size running or idle, that opens a menu of models and efforts. Claude Code and Codex can switch mid-session (Claude at once, Codex on the next turn); another engine shows the model as the same chip without a menu. */
export function ModelChip({ s }: { s: CodeSession }) {
  const eng = s.engine ?? 'claude-code'
  const [models, setModels] = useState<CodeEngineOption['models']>([])
  const [note, setNote] = useState('') // transient: shown on the chip itself for a moment, so nothing in the header moves
  const [picked, setPicked] = useState('') // what was picked here, until the record catches up
  const effort = picked || s.effort || ''
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 2000); return () => clearTimeout(t) }, [note])
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (CAN_SWITCH.has(eng)) void tabApi.engines().then((r) => setModels(r.engines.find((e) => e.id === eng)?.models ?? [])).catch(() => undefined) }, [eng])
  const caps = useCaps(s, open) // Claude Code's own model list (with each model's efforts) when it reported one; the engines list otherwise
  const list = modelChoices(eng, eng === 'claude-code' ? caps : null, models)
  const switchable = CAN_SWITCH.has(eng) && !!s.live
  const modelText = modelLabel(s.model, list) || engineLabel(s) // the header no longer names the engine, so the chip does when no model is set
  const effortText = EFFORTS.find((e) => e.value === effort)?.label
  const text = [modelText, effortText].filter(Boolean).join(' · ')
  const set = async (b: { model?: string; effort?: string }) => {
    setNote(''); setErr('')
    try { const r = await tabApi.setModel(s.id, b); setNote(r.applied === 'now' ? 'Applied' : 'Next turn') } catch (e) { setNote('Failed'); setErr(errText(e)) }
  }
  // Two sections, each showing its current value, so neither list has to be read to know where it stands. An unset effort says so (nothing checked) instead of guessing.
  const modelItems: MenuEntry[] = list.map((m) => ({ label: m.label, checked: m.id === s.model, onSelect: () => void set({ model: m.id }) }))
  const effortLabel = EFFORTS.find((e) => e.value === effort)?.label
  const items: MenuEntry[] = [
    { label: `Model \u00b7 ${modelLabel(s.model, list) || 'Default'}`, sub: modelItems },
    { label: `Effort \u00b7 ${effortLabel ?? 'Default'}`, sub: effortChoices(EFFORTS, s.model, list).map((e) => ({ label: e.label, checked: e.value === effort, onSelect: () => { setPicked(e.value); void set({ effort: e.value }) } })) },
    ...(eng === 'claude-code' || eng === 'codex' ? ['sep' as const, { label: 'Plan usage', node: <Suspense fallback={null}><RouteMeter route={eng === 'codex' ? 'chatgpt' : 'claude-cli'} /></Suspense> }] : []),
  ]
  return (
    <span className="ct-modelbox">
      <Button ref={btn} variant="ghost" size="sm" className="ct-model cshell-txt cshell-model" data-testid="ct-model" disabled={!switchable} aria-haspopup="menu" aria-expanded={open} aria-label={`Model and effort: ${text || 'default'}`} title={err || (switchable ? 'Model and effort' : CAN_SWITCH.has(eng) ? 'This session is closed. Resume it to change its model.' : `${engineLabel(s)} cannot switch models mid-session.`)} onClick={() => setOpen((o) => !o)}>
        <ProviderLogo model={s.model} engine={eng} size={14} fallback={<Icon name={ENGINE_ICON[eng] ?? 'code'} size={14} />} />
        {note ? <span className="truncate">{note}</span> : <><span className="truncate">{modelText}</span>{effortText && <span className="ct-model-eff truncate" data-testid="ct-model-eff">{effortText}</span>}</>}
      </Button>
      {open && <Menu anchor={btn} items={items} label="Model and effort" onClose={() => setOpen(false)} />}
      <span className="sr-only" role="status">{note}</span>
    </span>
  )
}
