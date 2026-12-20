import type { ModelCapsInfo, ModelOverride, ProviderInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { SettingRow } from '../pages/settingRow'
import type { Save } from '../pages/common'
import { Field, Button, Select } from '../ui'

const TRI = [{ value: '', get label() { return t('Detected') } }, { value: 'yes', get label() { return t('Yes') } }, { value: 'no', get label() { return t('No') } }]
import { groupModels, modelName } from './ModelSelect'
import { ModelPicker } from './ModelPicker'
import { t, localeTag } from '../../../shared/i18n'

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
    <SettingRow setting="models.model-details" label={t('Model details')} desc={t('Correct the context window, image support, reasoning and price Tabs assumes for a model.')}>
      <Button type="button" aria-label={t('Edit model details')} aria-expanded={open} onClick={() => setOpen(!open)} size="sm">{open ? t('Hide') : t('Edit')}</Button>
      {open && (
        <div className="stack gap" style={{ marginTop: 'var(--s-3)' }}>
          {list && <ModelPicker label={t('Model to describe')} value={model} options={[]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={setModel} />}
          {caps && <p className="hint">{t('Now: {v0} tokens ({v1}), {v2} images, {v3}.', { v0: caps.contextWindow.toLocaleString(localeTag()), v1: FROM[caps.from.contextWindow], v2: caps.vision ? 'reads' : 'cannot read', v3: caps.priceIn !== undefined ? `$${caps.priceIn} in / $${caps.priceOut} out per 1M` : 'no price set' })}</p>}
          <Field label={t('Context window (tokens)')}>{(id) => <input id={id} inputMode="numeric" value={ctx} placeholder={t('Detected')} onChange={(e) => setCtx(e.target.value)} />}</Field>
          <Field label={t('Can read images')}>{(id) => <Select id={id} label={t('Can read images')} value={vision} onChange={(v) => setVision(v as Tri)} options={TRI} />}</Field>
          <Field label={t('Takes a reasoning effort setting')}>{(id) => <Select id={id} label={t('Takes a reasoning effort setting')} value={reasoning} onChange={(v) => setReasoning(v as Tri)} options={TRI} />}</Field>
          <Field label={t('Price in (USD per 1M tokens)')}>{(id) => <input id={id} inputMode="decimal" value={pin} placeholder={t('Unknown')} onChange={(e) => setPin(e.target.value)} />}</Field>
          <Field label={t('Price out (USD per 1M tokens)')}>{(id) => <input id={id} inputMode="decimal" value={pout} placeholder={t('Unknown')} onChange={(e) => setPout(e.target.value)} />}</Field>
          <div className="row gap">
            <Button type="button" disabled={busy} onClick={submit} variant="primary" size="sm">{t('Save')}</Button>
            <Button type="button" disabled={busy || !settings.modelOverrides?.[model]} onClick={() => write(null)} variant="ghost" size="sm">{t('Reset')}</Button>
          </div>
        </div>
      )}
    </SettingRow>
  )
}
