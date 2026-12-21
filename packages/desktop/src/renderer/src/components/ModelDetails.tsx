import type { ModelCapsInfo, ModelOverride, ProviderInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { SettingRow } from '../pages/settingRow'
import type { Save } from '../pages/common'
import { Field, Button, Select } from '../ui'
import { buildOverride, FROM_LABEL, OVERRIDE_TRIS, tri, type Tri, type TriKey } from '../lib/capChips'
import { groupModels, modelName } from './ModelSelect'
import { ModelPicker } from './ModelPicker'
import { t, localeTag } from '../../../shared/i18n'

const TRI = [{ value: '', get label() { return t('Detected') } }, { value: 'yes', get label() { return t('Yes') } }, { value: 'no', get label() { return t('No') } }]
const num = (s: string): number | undefined => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : undefined }
const EMPTY: Record<TriKey, Tri> = { vision: '', tools: '', documents: '', parallelTools: '', imageResults: '', structuredOutput: '', reasoning: '' }

/** One tri-state line per owner-correctable ability, in the order shown. */
const TRI_FIELDS: { key: TriKey; label: () => string }[] = [
  { key: 'vision', label: () => t('Can read images') },
  { key: 'imageResults', label: () => t('Gets images inside tool results') },
  { key: 'tools', label: () => t('Can call tools') },
  { key: 'parallelTools', label: () => t('Can call several tools at once') },
  { key: 'documents', label: () => t('Reads PDFs natively') },
  { key: 'structuredOutput', label: () => t('Can answer in a JSON schema') },
  { key: 'reasoning', label: () => t('Takes a reasoning effort setting') },
]
const yn = (v: boolean) => (v ? t('yes') : t('no'))

/** Dev mode: correct what Boathouse believes about one model (context window, abilities, price). "Detected" = use what it detected. */
export function ModelDetails({ list, save }: { list: ProviderInfo[] | null; save: Save }) {
  const { settings, devMode } = useApp()
  const [open, setOpen] = useState(false)
  const [model, setModel] = useState(settings.model)
  const [caps, setCaps] = useState<ModelCapsInfo | null>(null)
  const stored: ModelOverride = settings.modelOverrides?.[model] ?? {}
  const [ctx, setCtx] = useState('')
  const [tris, setTris] = useState<Record<TriKey, Tri>>(EMPTY)
  const [pin, setPin] = useState('')
  const [pout, setPout] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setCtx(stored.contextWindow?.toString() ?? ''); setPin(stored.priceIn?.toString() ?? ''); setPout(stored.priceOut?.toString() ?? '')
    setTris(Object.fromEntries(OVERRIDE_TRIS.map((k) => [k, tri(stored[k])])) as Record<TriKey, Tri>)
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
  const submit = () => write(buildOverride({ contextWindow: num(ctx), priceIn: num(pin), priceOut: num(pout), ...tris }))
  const imagesNow = (c: ModelCapsInfo) => (!c.visionKnown ? t('unknown') : c.vision ? t('reads') : t('cannot read'))
  return (
    <SettingRow block setting="models.model-details" label={t('Model details')} desc={t('Correct the context window, abilities, reasoning and price Tabs assumes for a model.')}>
      <div className="stack gap" style={{ width: '100%', alignItems: 'flex-start' }}>
      <Button type="button" aria-label={t('Edit model details')} aria-expanded={open} onClick={() => setOpen(!open)} size="sm">{open ? t('Hide') : t('Edit')}</Button>
      {open && (
        <div className="stack gap" style={{ width: '100%' }}>
          {list && <ModelPicker label={t('Model to describe')} value={model} options={[]} groups={groupModels(list, devMode)} nameOf={modelName(list)} onChange={setModel} />}
          {caps && (
            <>
              <p className="hint">{t('Now: {v0} tokens ({v1}), {v2} images ({v3}), {v4}.', { v0: caps.contextWindow.toLocaleString(localeTag()), v1: FROM_LABEL[caps.from.contextWindow], v2: imagesNow(caps), v3: FROM_LABEL[caps.from.vision], v4: caps.priceIn !== undefined ? `$${caps.priceIn} in / $${caps.priceOut} out per 1M` : 'no price set' })}</p>
              <p className="hint">{t('Tools {v0} ({v1}), images in tool results {v2} ({v3}), several tools at once {v4} ({v5}), PDFs {v6} ({v7}), JSON schema {v8} ({v9}).', {
                v0: yn(caps.tools), v1: FROM_LABEL[caps.from.tools], v2: yn(caps.imageResults), v3: FROM_LABEL[caps.from.imageResults], v4: yn(caps.parallelTools), v5: FROM_LABEL[caps.from.parallelTools],
                v6: yn(caps.documents), v7: FROM_LABEL[caps.from.documents], v8: yn(caps.structuredOutput), v9: FROM_LABEL[caps.from.structuredOutput] })}</p>
            </>
          )}
          <Field label={t('Context window (tokens)')}>{(id) => <input id={id} inputMode="numeric" value={ctx} placeholder={t('Detected')} onChange={(e) => setCtx(e.target.value)} />}</Field>
          {TRI_FIELDS.map((f) => (
            <Field key={f.key} label={f.label()}>{(id) => <Select id={id} label={f.label()} value={tris[f.key]} onChange={(v) => setTris((s) => ({ ...s, [f.key]: v as Tri }))} options={TRI} />}</Field>
          ))}
          <Field label={t('Price in (USD per 1M tokens)')}>{(id) => <input id={id} inputMode="decimal" value={pin} placeholder={t('Unknown')} onChange={(e) => setPin(e.target.value)} />}</Field>
          <Field label={t('Price out (USD per 1M tokens)')}>{(id) => <input id={id} inputMode="decimal" value={pout} placeholder={t('Unknown')} onChange={(e) => setPout(e.target.value)} />}</Field>
          <div className="row gap">
            <Button type="button" disabled={busy} onClick={submit} variant="primary" size="sm">{t('Save')}</Button>
            <Button type="button" disabled={busy || !settings.modelOverrides?.[model]} onClick={() => write(null)} variant="ghost" size="sm">{t('Reset')}</Button>
          </div>
        </div>
      )}
      </div>
    </SettingRow>
  )
}
