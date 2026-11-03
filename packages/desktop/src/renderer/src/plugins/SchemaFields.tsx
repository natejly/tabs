import type { PluginInfo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import type { Save } from '../pages/common'
import { SettingRow } from '../pages/settingRow'
import { Switch } from '../ui'
import { fieldValue } from './schemaValue'

let schemas: Promise<PluginInfo[]> | undefined // shared across mounts: only the first open waits

/** The settings a plugin declares in its manifest, as rows. Writes only plugins[id][key]; the server merges and mirrors the flat legacy key. */
export function SchemaFields({ id, save }: { id: string; save: Save }) {
  const { settings } = useApp()
  const [fields, setFields] = useState<NonNullable<PluginInfo['settings']>['fields']>([])
  useEffect(() => { (schemas ??= api.plugins().catch((e) => { schemas = undefined; throw e })).then((l) => setFields(l.find((p) => p.id === id)?.settings?.fields ?? [])).catch(() => {}) }, [id])
  const put = (key: string) => (v: unknown) => save({ plugins: { [id]: { [key]: v } } })
  return (
    <>
      {fields.map((f) => {
        const v = fieldValue(settings as never, id, f), set = put(f.key)
        return (
          <SettingRow key={f.key} label={f.label} desc={f.desc}>
            {f.kind === 'toggle' ? <Switch checked={v === true} label={f.label} onChange={set} />
              : (htmlId) => f.kind === 'select' ? <select id={htmlId} value={String(v)} onChange={(e) => set(e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : f.kind === 'number' ? <input id={htmlId} type="number" min={f.min} max={f.max} value={Number(v)} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n >= f.min && n <= f.max) set(n) }} />
              : <input id={htmlId} value={String(v)} onChange={(e) => set(e.target.value)} />}
          </SettingRow>
        )
      })}
    </>
  )
}
