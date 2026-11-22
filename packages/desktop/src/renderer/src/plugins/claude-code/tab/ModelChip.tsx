import type { CodeEngineOption, CodeSession } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { Select } from '../../../ui'
import { tabApi } from './api'

const EFFORTS = [{ value: 'low', label: 'Low effort' }, { value: 'medium', label: 'Medium effort' }, { value: 'high', label: 'High effort' }, { value: 'xhigh', label: 'Extra high effort' }, { value: 'max', label: 'Max effort' }]
const CAN_SWITCH = new Set(['claude-code', 'codex'])

/** The session's model chip. Claude Code and Codex can switch model and effort mid-session (Claude at once, Codex on the next turn); another engine shows the model as plain text. */
export function ModelChip({ s }: { s: CodeSession }) {
  const eng = s.engine ?? 'claude-code'
  const [models, setModels] = useState<CodeEngineOption['models']>([])
  const [note, setNote] = useState('')
  const [effort, setEffort] = useState('') // the session record does not publish it: what was picked here
  useEffect(() => { if (CAN_SWITCH.has(eng)) void tabApi.engines().then((r) => setModels(r.engines.find((e) => e.id === eng)?.models ?? [])).catch(() => undefined) }, [eng])
  if (!CAN_SWITCH.has(eng) || !s.live) return s.model ? <span>{s.model}</span> : null
  const set = async (b: { model?: string; effort?: string }) => {
    setNote('')
    try { const r = await tabApi.setModel(s.id, b); setNote(r.applied === 'now' ? 'Applied' : 'Applies next turn') } catch (e) { setNote(errText(e)) }
  }
  return (
    <span className="ct-model" data-testid="ct-model">
      {models.length > 0 ? <Select label="Model" value={s.model ?? ''} options={models.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => void set({ model: v })} /> : s.model && <span>{s.model}</span>}
      <Select label="Effort" value={effort} options={EFFORTS} placeholder="Effort" onChange={(v) => { setEffort(v); void set({ effort: v }) }} />
      {note && <span className="hint" role="status">{note}</span>}
    </span>
  )
}
