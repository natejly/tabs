import type { ModelCapsInfo, ModelOverride, ProviderInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { SettingRow } from '../pages/settingRow'
import type { Save } from '../pages/common'
import { Field, Button } from '../ui'
import { groupModels, modelName } from './ModelSelect'
import { ModelPicker } from './ModelPicker'

const FROM = { override: 'your value', provider: "from the provider's list", 'built-in': 'built in', default: 'default', none: 'unknown' } as const
type Tri = '' | 'yes' | 'no'
const tri = (v: boolean | undefined): Tri => (v === undefined ? '' : v ? 'yes' : 'no')
const bool = (t: Tri): boolean | undefined => (t === '' ? undefined : t === 'yes')
const num = (s: string): number | undefined => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : undefined }

/** Dev mode: correct what Boathouse believes about one model (context window, vision, reasoning, price). Blank = use what it detected. */
export function ModelDetails({ list, save }: { list: ProviderInfo[] | null; save: Save }) {
  const { settings, devMode } = useApp()
  const [open, setOpen] = useState(false)
  const [model, setModel] = useState(settings.model)
  const [caps, setCaps] = useState<ModelCapsInfo | null>(null)
  const stored: ModelOverride = settings.modelOverrides?.[model] ?? {}
  const [ctx, setCtx] = useState('')
  const [vision, setVision] = useState<Tri>('')
  const [reasoning, setReasoning] = useState<Tri>('')
  const [pin, setPin] = useState('')
  const [pout, setPout] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setCtx(stored.contextWindow?.toString() ?? ''); setVision(tri(stored.vision)); setReasoning(tri(stored.reasoning)); setPin(stored.priceIn?.toString() ?? ''); setPout(stored.priceOut?.toString() ?? '')
    if (open) api.modelCaps(model).then(setCaps).catch(() => setCaps(null))
  }, [model, open, settings.modelOverrides]) // eslint-disable-line react-hooks/exhaustive-deps
  const write = async (next: ModelOverride | null) => {
    setBusy(true)
    try {
      const all = { ...settings.modelOverrides }
      if (next && Object.keys(next).length) all[model] = next; else delete all[model]
      await save({ modelOverrides: all })
    } finally { setBusy(false) }
  }
  const submit = () => write({
    ...(num(ctx) ? { contextWindow: Math.round(num(ctx)!) } : {}), ...(bool(vision) !== undefined ? { vision: bool(vision) } : {}), ...(bool(reasoning) !== undefined ? { reasoning: bool(reasoning) } : {}),
    ...(num(pin) !== undefined ? { priceIn: num(pin) } : {}), ...(num(pout) !== undefined ? { priceOut: num(pout) } : {}),
  })
  return (
    <SettingRow setting="models.model-details" label="Model details" desc="Correct the context window, image support, reasoning and price Boathouse assumes for a model.">
      <Button type="button" aria-label="Edit model details" aria-expanded={open} onClick={() => setOpen(!open)} size="sm">{open ? 'Hide' : 'Edit'}</Button>
      {open && (
        <div className="stack gap" style={{ marginTop: 'var(--s-3)' }}>
          {list && <ModelPicker label="Model to describe" value={model} options={[]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={setModel} />}
          {caps && <p className="hint">Now: {caps.contextWindow.toLocaleString()} tokens ({FROM[caps.from.contextWindow]}), {caps.vision ? 'reads' : 'cannot read'} images, {caps.priceIn !== undefined ? `$${caps.priceIn} in / $${caps.priceOut} out per 1M` : 'no price set'}.</p>}
          <Field label="Context window (tokens)">{(id) => <input id={id} inputMode="numeric" value={ctx} placeholder="Detected" onChange={(e) => setCtx(e.target.value)} />}</Field>
          <Field label="Can read images">{(id) => <select id={id} value={vision} onChange={(e) => setVision(e.target.value as Tri)}><option value="">Detected</option><option value="yes">Yes</option><option value="no">No</option></select>}</Field>
          <Field label="Takes a reasoning effort setting">{(id) => <select id={id} value={reasoning} onChange={(e) => setReasoning(e.target.value as Tri)}><option value="">Detected</option><option value="yes">Yes</option><option value="no">No</option></select>}</Field>
          <Field label="Price in (USD per 1M tokens)">{(id) => <input id={id} inputMode="decimal" value={pin} placeholder="Unknown" onChange={(e) => setPin(e.target.value)} />}</Field>
          <Field label="Price out (USD per 1M tokens)">{(id) => <input id={id} inputMode="decimal" value={pout} placeholder="Unknown" onChange={(e) => setPout(e.target.value)} />}</Field>
          <div className="row gap">
            <Button type="button" disabled={busy} onClick={submit} variant="primary" size="sm">Save</Button>
            <Button type="button" disabled={busy || !settings.modelOverrides?.[model]} onClick={() => write(null)} variant="ghost" size="sm">Reset</Button>
          </div>
        </div>
      )}
    </SettingRow>
  )
}
