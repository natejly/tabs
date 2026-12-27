import { SECRET_REF, type PluginInfo, type Settings } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { NumberInput, type Save } from '../pages/common'
import { SettingRow } from '../pages/settingRow'
import { Switch } from '../ui'
import { SecretSourceInput } from './secrets/SecretSourceInput'
import { fieldValue } from './schemaValue'
import { t } from '../../../shared/i18n'

type Schema = NonNullable<PluginInfo['settings']>
type Field = Schema['fields'][number]

let schemas: Promise<PluginInfo[]> | undefined // shared across mounts: only the first open waits

/** The only write shape: the server merges it into plugins[id] and mirrors the flat legacy key. */
export const schemaPatch = (id: string, key: string, value: unknown) => ({ plugins: { [id]: { [key]: value } } })

/** Text keeps a draft and saves on blur when changed, not per keystroke. */
function TextField({ f, value, htmlId, set }: { f: Extract<Field, { kind: 'text' }>; value: string; htmlId: string; set: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  const blur = () => { if (draft !== value) set(draft) }
  return f.multiline
    ? <textarea id={htmlId} rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={blur} />
    : <input id={htmlId} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={blur} />
}

/** A stored secret is never shown: an empty password box saves what is typed on blur, and a stored one says so in its placeholder. */
function SecretField({ saved, htmlId, set }: { saved: boolean; htmlId: string; set: (v: string) => void }) {
  const [draft, setDraft] = useState('')
  const commit = () => { if (draft) { set(draft); setDraft('') } }
  // A reference (`{{secret:...}}`) saves as soon as it is complete: its source picker has no blur to wait for.
  return <SecretSourceInput id={htmlId} label={t('secret')} value={draft} onChange={(v) => { if (SECRET_REF.test(v)) { set(v); setDraft('') } else setDraft(v) }} input={(p) => <input id={htmlId} type="password" autoComplete="off" placeholder={saved ? t('Saved') : ''} value={p.value} onChange={(e) => p.onChange(e.target.value)} onBlur={commit} />} />
}

/** A choice of exactly On and Off is a switch. It still saves 'on' or 'off'. */
const onOff = (f: Field) => f.kind === 'select' && f.options.map((o) => o.value).sort().join() === 'off,on'

/** Props-only renderer of a plugin's settings schema as rows (testable without the app context). */
export function SchemaForm({ id, fields, settings, devMode, save, devOnly, setting }: { id: string; /** Registry id of the group: marks its first row. */ setting?: string; fields: Field[]; settings: Pick<Settings, 'plugins'> & Record<string, unknown>; devMode: boolean; save: Save; devOnly?: string[] }) {
  return (
    <>
      {fields.filter((f) => devMode || !devOnly?.includes(f.key)).map((f, i) => {
        const v = fieldValue(settings, id, f), set = (x: unknown) => save(schemaPatch(id, f.key, x))
        return (
          <SettingRow key={f.key} setting={i === 0 ? setting : undefined} label={f.label} desc={f.desc} block={f.kind === 'text' && f.multiline}>
            {f.kind === 'toggle' ? <Switch checked={v === true} label={f.label} onChange={set} />
              : onOff(f) ? <Switch checked={v === 'on'} label={f.label} onChange={(on) => set(on ? 'on' : 'off')} />
              : (htmlId) => f.kind === 'select' ? <select id={htmlId} value={String(v)} onChange={(e) => set(e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : f.kind === 'number' ? <NumberInput id={htmlId} value={Number(v)} min={f.min} max={f.max} int={Number.isInteger(f.min) && Number.isInteger(f.max) && Number.isInteger(f.default)} unit="" onCommit={set} />
              : f.kind === 'secret' ? <SecretField saved={!!v} htmlId={htmlId} set={set} />
              : <TextField f={f} value={String(v)} htmlId={htmlId} set={set} />}
          </SettingRow>
        )
      })}
    </>
  )
}

/** The settings a plugin declares in its manifest, as rows. */
export function SchemaSettings({ id, save, setting }: { id: string; save: Save; setting?: string }) {
  const { settings, devMode } = useApp()
  const [schema, setSchema] = useState<Schema>({ fields: [] })
  useEffect(() => { (schemas ??= api.plugins().catch((e) => { schemas = undefined; throw e })).then((l) => setSchema(l.find((p) => p.id === id)?.settings ?? { fields: [] })).catch(() => {}) }, [id])
  return <SchemaForm id={id} fields={schema.fields} devOnly={schema.devOnly} settings={settings as never} devMode={devMode} save={save} setting={setting} />
}
