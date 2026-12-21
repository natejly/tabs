import { useEffect, useState } from 'react'
import { cleanStyleValue, FONT_FAMILIES, FONT_WEIGHTS, lockedSide, recordChange, rgbToHex, STYLE_PROPS, type StyleChange, type StyleProp } from '../../../shared/styleTweak'
import { Checkbox, Select } from '../ui'
import { BLACK } from '../lib/artColors'
import { msg, t, t as tl, tn } from '../../../shared/i18n'

/**
 * Live style tweaks (P91): with elements selected in the annotation editor, this panel edits the look of one of them on the page (main/web.ts `webStyle`) and keeps each edit as
 * property, previous value, new value in `changes`, which ride on the annotation to the Bot. Cancel puts the page back (PickOverlay calls style 'revert').
 */
export interface StyleTarget { selector: string; label: string }
const firstColor = (v: string): string => /rgba?\([^)]*\)/.exec(v)?.[0] ?? v
const px = (v: string | undefined): number => Number.parseFloat(v ?? '')

export function StyleTweakPanel({ guestId, targets, changes, onChanges }: { guestId: number; targets: StyleTarget[]; changes: StyleChange[]; onChanges(c: StyleChange[]): void }) {
  const [at, setAt] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const [bad, setBad] = useState<string | null>(null)
  const [lock, setLock] = useState(true)
  const t = targets[Math.min(at, targets.length - 1)]
  const selector = t?.selector
  useEffect(() => {
    if (!selector) return
    let dead = false
    void window.desktop.web?.style(guestId, 'read', selector).then((r) => { if (!dead && r.ok) setValues(r.values) })
    return () => { dead = true }
  }, [guestId, selector])
  if (!selector) return null
  const set = async (prop: string, raw: string): Promise<{ previous: string; values: Record<string, string> } | null> => {
    const v = cleanStyleValue(prop, raw)
    if (v === null) { setBad(prop); return null }
    const r = await window.desktop.web?.style(guestId, 'set', selector, prop, v)
    if (!r?.ok) { setBad(prop); return null }
    setBad(null)
    setValues(r.values)
    onChanges(recordChange(changes, { selector, property: prop, previous: r.previous ?? '', value: v }))
    return { previous: r.previous ?? '', values: r.values }
  }
  // `changes` is read at call time, so a second edit in the same tick (the locked side) must build on the first: apply both in one list.
  const edit = async (p: StyleProp, raw: string) => {
    const before = values
    const first = await set(p.prop, raw)
    if (!first || !lock || (p.prop !== 'width' && p.prop !== 'height')) return
    const other = p.prop === 'width' ? 'height' : 'width'
    const next = px(first.values[p.prop])
    const v = `${lockedSide(px(before[p.prop]), px(before[other]), next)}px`
    const r2 = await window.desktop.web?.style(guestId, 'set', selector, other, v)
    if (r2?.ok) { setValues(r2.values); onChanges(recordChange(recordChange(changes, { selector, property: p.prop, previous: first.previous, value: cleanStyleValue(p.prop, raw)! }), { selector, property: other, previous: r2.previous ?? '', value: v })) }
  }
  const field = (p: StyleProp) => {
    const v = values[p.prop] ?? ''
    const common = { 'aria-label': p.label, 'aria-invalid': bad === p.prop || undefined }
    if (p.kind === 'family') return <Select label={p.label} value={FONT_FAMILIES.find((f) => v.toLowerCase().includes(f)) ?? ''} options={FONT_FAMILIES} onChange={(x) => void edit(p, x)} placeholder={tl('Keep')} />
    if (p.kind === 'weight') return <Select label={p.label} value={FONT_WEIGHTS.includes(v as never) ? v : ''} options={FONT_WEIGHTS} onChange={(x) => void edit(p, x)} placeholder={v || tl('Keep')} />
    if (p.kind === 'color') return <input {...common} className="style-color" type="color" value={rgbToHex(firstColor(v)) ?? BLACK} onChange={(e) => void edit(p, e.target.value)} />
    if (p.kind === 'number') return <input {...common} className="style-range" type="range" min={0} max={1} step={0.05} value={v === '' ? 1 : Number(v)} onChange={(e) => void edit(p, e.target.value)} />
    return <input key={`${selector}-${p.prop}-${v}`} {...common} className="input style-text" defaultValue={v} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void edit(p, e.currentTarget.value) } }} onBlur={(e) => { if (e.currentTarget.value !== v) void edit(p, e.currentTarget.value) }} />
  }
  return (
    <div className="style-panel" role="group" aria-label={tl('Style')}>
      {targets.length > 1 && <Select className="style-wide" label={tl('Element')} value={String(at)} options={targets.map((x, i) => ({ value: String(i), label: x.label }))} onChange={(x) => setAt(Number(x))} />}
      {([msg('Text'), msg('Color'), msg('Box'), msg('Spacing')] as const).map((g) => (
        <div key={g} className="style-group"><span className="style-heading">{tl(g)}</span>
          {STYLE_PROPS.filter((p) => p.group === g).map((p) => <div key={p.prop} className="style-row"><span>{p.label}</span>{field(p)}</div>)}
          {g === 'Box' && <Checkbox checked={lock} onChange={setLock} label={tl('Keep width and height in proportion')} />}
        </div>
      ))}
      <span className="hint">{changes.length ? tn(changes.length, '{n} change will be sent', '{n} changes will be sent') : tl('Edits show on the page and are sent with the comment.')}</span>
    </div>
  )
}
