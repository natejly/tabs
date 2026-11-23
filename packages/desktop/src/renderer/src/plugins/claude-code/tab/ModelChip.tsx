import type { CodeEngineOption, CodeSession } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { Button, Menu, type MenuEntry } from '../../../ui'
import { tabApi } from './api'

const EFFORTS = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra high' }, { value: 'max', label: 'Max' }]
const CAN_SWITCH = new Set(['claude-code', 'codex'])

/** What the chip says for a model id: its listed label, else the raw id in plain text (an id the list does not know is not an error). */
export const modelLabel = (id: string | undefined, models: CodeEngineOption['models']): string => (id ? models.find((m) => m.id === id)?.label ?? id : '')

/** The session's model chip: one compact button, the same size running or idle, that opens a menu of models and efforts. Claude Code and Codex can switch mid-session (Claude at once, Codex on the next turn); another engine shows the model as the same chip without a menu. */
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
  const switchable = CAN_SWITCH.has(eng) && !!s.live
  const text = [modelLabel(s.model, models), EFFORTS.find((e) => e.value === effort)?.label].filter(Boolean).join(' · ')
  if (!text && !switchable) return null
  const set = async (b: { model?: string; effort?: string }) => {
    setNote(''); setErr('')
    try { const r = await tabApi.setModel(s.id, b); setNote(r.applied === 'now' ? 'Applied' : 'Next turn') } catch (e) { setNote('Failed'); setErr(errText(e)) }
  }
  // Two sections, each showing its current value, so neither list has to be read to know where it stands. An unset effort says so (nothing checked) instead of guessing.
  const modelItems: MenuEntry[] = (eng === 'claude-code' && !models.some((m) => m.id === 'default') ? [{ id: 'default', label: 'Default' }] : []).concat(models).map((m) => ({ label: m.label, checked: m.id === s.model, onSelect: () => void set({ model: m.id }) }))
  const effortLabel = EFFORTS.find((e) => e.value === effort)?.label
  const items: MenuEntry[] = [
    { label: `Model \u00b7 ${modelLabel(s.model, models) || 'Default'}`, sub: modelItems },
    { label: `Effort \u00b7 ${effortLabel ?? 'Default'}`, sub: EFFORTS.map((e) => ({ label: e.label, checked: e.value === effort, onSelect: () => { setPicked(e.value); void set({ effort: e.value }) } })) },
  ]
  return (
    <span className="ct-modelbox">
      <Button ref={btn} variant="ghost" size="sm" className="ct-model" data-testid="ct-model" disabled={!switchable} aria-haspopup="menu" aria-expanded={open} aria-label={`Model and effort: ${text || 'default'}`} title={err || (switchable ? 'Model and effort' : CAN_SWITCH.has(eng) ? 'This session is closed. Resume it to change its model.' : 'Model and effort')} onClick={() => setOpen((o) => !o)}>
        <span className="truncate">{note || text || 'Model'}</span><Icon name="chevronDown" size={12} />
      </Button>
      {open && <Menu anchor={btn} items={items} label="Model and effort" onClose={() => setOpen(false)} />}
      <span className="sr-only" role="status">{note}</span>
    </span>
  )
}
