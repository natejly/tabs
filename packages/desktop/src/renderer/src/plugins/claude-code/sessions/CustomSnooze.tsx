import { SNOOZE_FOREVER } from '@boathouse/protocol'
import { useState } from 'react'
import { Field } from '../../../ui'
import { Button, Dialog, Select } from '../../../ui'

const UNITS = [{ value: '1', label: 'Minutes' }, { value: '60', label: 'Hours' }, { value: '1440', label: 'Days' }]
const pad = (n: number): string => String(n).padStart(2, '0')
/** `datetime-local` value (local time) for a timestamp. */
const local = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` }

/** Snooze → Custom…: a date and time, or a length of time from now. Calls `onPick` with the wake time in ms. */
export function CustomSnooze({ title, onPick, onClose }: { title: string; onPick(until: number): void; onClose(): void }) {
  const now = Date.now()
  const [mode, setMode] = useState<'at' | 'in'>('in')
  const [at, setAt] = useState(local(now + 3_600_000))
  const [n, setN] = useState('2')
  const [unit, setUnit] = useState('60')
  const until = mode === 'at' ? new Date(at).getTime() : Date.now() + Number(n) * Number(unit) * 60_000
  const ok = Number.isFinite(until) && until > Date.now() && until < SNOOZE_FOREVER && (mode === 'at' || Number(n) >= 1)
  return (
    <Dialog size="sm" title={`Snooze "${title}"`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!ok} data-testid="snooze-custom-ok" onClick={() => onPick(until)}>Snooze</Button></>}>
      <div className="stack gap-3">
        <Select label="Snooze until" value={mode} options={[{ value: 'in', label: 'For a length of time' }, { value: 'at', label: 'Until a date and time' }]} onChange={(v) => setMode(v as 'at' | 'in')} />
        {mode === 'at'
          ? <Field label="Wake at">{(id) => <input id={id} className="input" type="datetime-local" value={at} min={local(now)} onChange={(e) => setAt(e.target.value)} />}</Field>
          : <div className="row gap"><Field label="For">{(id) => <input id={id} className="input tnum" type="number" min={1} value={n} onChange={(e) => setN(e.target.value)} />}</Field><Select label="Unit" value={unit} options={UNITS} onChange={setUnit} /></div>}
      </div>
    </Dialog>
  )
}
