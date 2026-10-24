import { useCallback, useEffect, useState } from 'react'
import type { CapabilitySlot, Settings } from '@boathouse/protocol'
import { api, errText } from '../api'
import { useApp } from '../context'
import { Field } from '../ui'
import { Sec } from './common'

const MISSING = "The container CLI isn't installed, so Apple containers stay off."

/** Settings › Computer. `appleAvailable` is false when the `container` CLI is not on PATH. */
export function ComputerRuntime({ value, appleAvailable, note, onChange }: {
  value: 'docker' | 'apple-container'
  appleAvailable: boolean
  note?: string
  onChange(v: 'docker' | 'apple-container'): void
}) {
  return (
    <>
      <Field label="Bot computers run in">
        {(id) => (
          <select id={id} value={value} onChange={(e) => onChange(e.target.value as 'docker' | 'apple-container')}>
            <option value="docker">Docker</option>
            <option value="apple-container" disabled={!appleAvailable}>Apple containers</option>
          </select>
        )}
      </Field>
      {!appleAvailable && note && <p className="hint" role="status">{note}</p>}
    </>
  )
}

export function WebPagesField({ value, onChange }: { value: Settings['webPages']; onChange(v: Settings['webPages']): void }) {
  return (
    <Field label="How the bot sees web pages">
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value as Settings['webPages'])}>
          <option value="screenshots">Screenshots only</option>
          <option value="map">Screenshots + page map</option>
        </select>
      )}
    </Field>
  )
}

export function ComputerSettings() {
  const { settings, patchSettings } = useApp()
  const [slot, setSlot] = useState<CapabilitySlot | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    api.capabilities().then((rows) => setSlot(rows.find((r) => r.id === 'sandbox') ?? null)).catch((e) => setErr(errText(e)))
  }, [])
  useEffect(() => { load() }, [load])
  const apple = slot?.providers.find((p) => p.id === 'apple-container')
  const appleAvailable = apple?.state === 'available' || apple?.state === 'enabled'
  const value = slot?.global === 'apple-container' ? 'apple-container' : 'docker'
  return (
    <Sec title="Computer">
      {err && <p className="error-text" role="alert">{err}</p>}
      {slot && (
        <ComputerRuntime
          value={value}
          appleAvailable={appleAvailable}
          note={appleAvailable ? undefined : (apple?.hint ?? MISSING)}
          onChange={async (id) => {
            setErr(null)
            try { setSlot(await api.setCapability('sandbox', id)) } catch (e) { setErr(errText(e)) }
          }}
        />
      )}
      <WebPagesField
        value={settings.webPages === 'map' ? 'map' : 'screenshots'}
        onChange={(webPages) => {
          setErr(null)
          patchSettings({ webPages }).catch((e) => setErr(errText(e)))
        }}
      />
    </Sec>
  )
}
