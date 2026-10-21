// Task-1 stand-in for the real registry (replaced by registry.ts). Test-only.
import type { ParamSpec } from './types.js'
const P = (s: string): ParamSpec => {
  const [name, type = 'any'] = s.replace('!', '').split(':')
  return { name, type, ...(s.includes('!') ? { required: true } : {}) }
}
const tone = ['good', 'warn', 'bad', 'info', 'muted']
export const TEST_REGISTRY: Record<string, { params: ParamSpec[] }> = Object.fromEntries(Object.entries({
  Stack: ['children!', 'gap'], Row: ['children!', 'gap', 'align'], Grid: ['children!', 'cols'], Card: ['title!', 'children!'],
  Tabs: ['tabs!'], Tab: ['label!', 'children!'], Heading: ['text!', 'level'], Text: ['text!', 'tone'], Tag: ['text!', 'tone'],
  Progress: ['value!', 'max', 'label'], Input: ['label!', 'bind:bind!', 'placeholder'], NumberInput: ['label!', 'bind:bind!', 'min', 'max', 'step'],
  Select: ['label!', 'bind:bind!', 'options!'], Slider: ['label!', 'bind:bind!', 'min!', 'max!', 'step'], Switch: ['label!', 'bind:bind!'],
  Checkbox: ['label!', 'bind:bind!'], DatePicker: ['label!', 'bind:bind!'], Button: ['label!', 'action!', 'variant'],
  Table: ['columns!', 'rows!'], Chart: ['type!', 'labels!', 'series!'], Stat: ['label!', 'value!', 'unit', 'tone'], Math: ['tex!'],
  Diagram: ['src!'], Code: ['code!', 'lang'], Link: ['label!', 'url!'], Divider: [],
}).map(([n, ps]) => [n, { params: ps.map((p) => {
  const s = P(p)
  return (n === 'Text' || n === 'Tag' || n === 'Stat') && s.name === 'tone' ? { ...s, enum: tone } : s
}) }]))
export const TEST_FNS = ['Count', 'First', 'Last', 'Sum', 'Avg', 'Min', 'Max', 'Round', 'Abs', 'Floor', 'Ceil', 'Sort', 'Filter', 'Each', 'Map', 'Slice',
  'Concat', 'Format', 'Upper', 'Join', 'Today', 'AddDays', 'FormatDate', 'If', 'Eq']
