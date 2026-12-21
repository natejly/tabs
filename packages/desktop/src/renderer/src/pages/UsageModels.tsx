import { DEFAULT_USAGE_CONFIG, USAGE_RETENTION_OPTIONS } from '@boathouse/protocol'
import type { UsageConfig, UsagePriceOverride, UsageRangeResponse } from '@boathouse/protocol'
import { useState } from 'react'
import { notifyError, useApp } from '../context'
import { modelName, useProviders } from '../components/ModelSelect'
import { Button, Checkbox, Combobox, Select } from '../ui/index'
import { Field, Modal } from '../ui'
import { formatUsd } from '../lib/format'
import { SettingRow } from './settingRow'
import { Sec } from './common'
import { t } from '../../../shared/i18n'

const RETENTION = USAGE_RETENTION_OPTIONS.map((d) => ({ value: String(d), label: d === 0 ? 'Forever' : d === 365 ? '1 year' : `${d} days` }))
const FILTER_MODES = [{ value: 'off', get label() { return t('Show every model') } }, { value: 'include', get label() { return t('Only these models') } }, { value: 'exclude', get label() { return t('All except these') } }]
const num = (s: string): number | undefined => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : undefined }
const priceText = (p: UsagePriceOverride): string => `$${p.in} in / $${p.out} out per 1M`

/** One model's price and the name it counts as. Blank price fields remove the override. */
function ModelDialog({ model, label, models, cfg, onSave, onClose }: { model: string; label(m: string): string; models: string[]; cfg: UsageConfig; onSave(next: UsageConfig): Promise<void>; onClose(): void }) {
  const p = cfg.priceOverrides[model]
  const [pin, setPin] = useState(p?.in.toString() ?? '')
  const [pout, setPout] = useState(p?.out.toString() ?? '')
  const [cr, setCr] = useState(p?.cacheRead?.toString() ?? '')
  const [cw, setCw] = useState(p?.cacheWrite?.toString() ?? '')
  const [alias, setAlias] = useState(cfg.aliases[model] ?? '')
  const [busy, setBusy] = useState(false)
  const targets = [{ value: '', label: t('Itself (no alias)') }, ...models.filter((m) => m !== model && !cfg.aliases[m]).map((m) => ({ value: m, label: label(m) }))] // an alias may not point at another alias
  const priceOk = (pin.trim() === '' && pout.trim() === '') || (num(pin) !== undefined && num(pout) !== undefined)
  const save = async () => {
    setBusy(true)
    try {
      const priceOverrides = { ...cfg.priceOverrides }
      if (pin.trim() === '' && pout.trim() === '') delete priceOverrides[model]
      else priceOverrides[model] = { in: num(pin)!, out: num(pout)!, ...(num(cr) !== undefined ? { cacheRead: num(cr) } : {}), ...(num(cw) !== undefined ? { cacheWrite: num(cw) } : {}) }
      const aliases = { ...cfg.aliases }
      if (alias) aliases[model] = alias; else delete aliases[model]
      await onSave({ ...cfg, priceOverrides, aliases })
      onClose()
    } catch (e) { notifyError(e) } finally { setBusy(false) }
  }
  const price = (l: string, v: string, set: (s: string) => void, ph: string) => <Field label={l}>{(id) => <input id={id} inputMode="decimal" value={v} placeholder={ph} aria-invalid={v.trim() !== '' && num(v) === undefined} onChange={(e) => set(e.target.value)} />}</Field>
  return (
    <Modal title={label(model)} onClose={onClose} footer={<><Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button type="button" variant="primary" disabled={busy || !priceOk} loading={busy} onClick={() => void save()}>{t('Save')}</Button></>}>
      <div className="stack gap">
        <p className="hint">{t('Prices are USD per 1M tokens. Leave input and output blank to use the built-in price. A new price also re-prices earlier paid calls that were recorded at $0.')}</p>
        {price('Input', pin, setPin, 'Built in')}
        {price('Output', pout, setPout, 'Built in')}
        {price('Cache read (optional)', cr, setCr, 'Built-in rate')}
        {price('Cache write (optional)', cw, setCw, 'Built-in rate')}
        <Field label={t('Count as')}>{(id) => <Combobox id={id} label={t('Count as')} value={alias} options={targets} onChange={setAlias} />}</Field>
      </div>
    </Modal>
  )
}

/** The Usage page's model prices, aliases, filter and history length (usageConfig in settings). `rep` supplies the models seen in the period. */
export function UsageModels({ rep }: { rep: UsageRangeResponse }) {
  const { settings, patchSettings } = useApp()
  const { list } = useProviders()
  const cfg = settings.usageConfig ?? DEFAULT_USAGE_CONFIG
  const label = (m: string) => (list ? modelName(list)(m) : undefined) ?? m.slice(m.indexOf(':') + 1)
  const models = [...new Set([...rep.models.map((m) => m.model), ...Object.keys(cfg.priceOverrides), ...Object.keys(cfg.aliases), ...Object.values(cfg.aliases), ...cfg.filter.models])].sort((a, b) => label(a).localeCompare(label(b)))
  const [editing, setEditing] = useState<string | null>(null)
  const write = (next: UsageConfig) => patchSettings({ usageConfig: next }).then(() => undefined)
  const quiet = (next: UsageConfig) => void write(next).catch(notifyError)
  const seen = new Map(rep.models.map((m) => [m.model, m]))
  return (
    <Sec title={t('Model prices and names')}>
      <SettingRow setting="usage.model-prices" label={t('Model prices')} desc={t('Set a price for a model, or count one model id as another.')}>
        <span className="hint">{t('{length} prices, {length2} aliases', { length: Object.keys(cfg.priceOverrides).length, length2: Object.keys(cfg.aliases).length })}</span>
      </SettingRow>
      {models.length === 0 ? <p className="hint">{t('No models used yet.')}</p> : (
        <table className="table" data-setting="usage.model-aliases">
          <thead><tr><th>{t('Model')}</th><th>{t('Price')}</th><th>{t('Counts as')}</th><th /></tr></thead>
          <tbody>
            {models.map((m) => {
              const s = seen.get(m)
              const unpriced = !cfg.priceOverrides[m] && !!s && s.usd === 0 && s.calls > 0
              return (
                <tr key={m}>
                  <td>{label(m)}</td>
                  <td>{cfg.priceOverrides[m] ? priceText(cfg.priceOverrides[m]) : unpriced ? t('Not priced') : s ? formatUsd(s.usd) : t('Built in')}</td>
                  <td>{cfg.aliases[m] ? label(cfg.aliases[m]) : ''}</td>
                  <td className="num"><Button type="button" size="sm" aria-label={`${unpriced ? 'Set price for' : 'Edit'} ${label(m)}`} onClick={() => setEditing(m)}>{unpriced ? t('Set price') : t('Edit')}</Button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <SettingRow setting="usage.model-filter" label={t('Model filter')} desc={t('Leave models out of the totals, or count only some.')}>
        <Select label={t('Model filter')} value={cfg.filter.mode} options={FILTER_MODES} onChange={(v) => quiet({ ...cfg, filter: { ...cfg.filter, mode: v as UsageConfig['filter']['mode'] } })} />
      </SettingRow>
      {cfg.filter.mode !== 'off' && (
        <div className="stack gap-1" role="group" aria-label={cfg.filter.mode === 'include' ? t('Models to count') : t('Models to leave out')}>
          {models.map((m) => <Checkbox key={m} label={label(m)} checked={cfg.filter.models.includes(m)} onChange={(on) => quiet({ ...cfg, filter: { ...cfg.filter, models: on ? [...cfg.filter.models, m] : cfg.filter.models.filter((x) => x !== m) } })} />)}
        </div>
      )}
      <SettingRow setting="usage.retention" label={t('Usage history kept')} desc={t('Per-call history older than this is deleted. Daily totals stay.')}>
        <Select label={t('Usage history kept')} value={String(cfg.retentionDays)} options={RETENTION} onChange={(v) => quiet({ ...cfg, retentionDays: Number(v) })} />
      </SettingRow>
      {editing && <ModelDialog model={editing} label={label} models={models} cfg={cfg} onSave={write} onClose={() => setEditing(null)} />}
    </Sec>
  )
}
