import { LOCAL_FONT_RE } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { MONO_FONTS, UI_FONTS } from '../lib/appearance'
import { Combobox } from '../ui'
import type { Save } from './common'
import { SettingRow } from './settingRow'

type Queried = { family: string }[]

/** Installed families via the Local Font Access API; empty when unavailable or denied. */
function useInstalledFonts(): string[] {
  const [fams, setFams] = useState<string[]>([])
  useEffect(() => {
    const q = (window as unknown as { queryLocalFonts?: () => Promise<Queried> }).queryLocalFonts
    q?.call(window).then((fs) => setFams([...new Set(fs.map((f) => f.family))].filter((f) => LOCAL_FONT_RE.test(`local:${f}`)).sort((a, b) => a.localeCompare(b))), () => {})
  }, [])
  return fams
}

function FontPick({ label, value, faces, installed, onPick }: { label: string; value: string; faces: typeof UI_FONTS; installed: string[]; onPick(id: string): void }) {
  const cur = value.startsWith('local:') ? value.slice(6) : faces.find((f) => f.id === value)?.label ?? faces[0]!.label
  const names = faces.map((f) => f.label)
  const opts = [...names, ...installed.filter((f) => !names.includes(f))]
  return (
    <SettingRow label={label}>
      {(id) => <Combobox id={id} label={label} value={cur} options={opts.includes(cur) ? opts : [...opts, cur]} onChange={(o) => onPick(faces.find((f) => f.label === o)?.id ?? `local:${o}`)} />}
    </SettingRow>
  )
}

/** Font, code font and text size rows with a live preview (the app already wears the chosen look, so the preview just uses its vars). */
export function FontSettings({ save }: { save: Save }) {
  const { settings } = useApp()
  const installed = useInstalledFonts()
  const size = settings.textSize ?? { compact: -1, default: 0, comfortable: 1 }[settings.density ?? 'default']
  return (
    <>
      <FontPick label="Font" value={settings.fontFamily ?? 'system'} faces={UI_FONTS} installed={installed} onPick={(fontFamily) => save({ fontFamily })} />
      <FontPick label="Code font" value={settings.monoFont ?? 'system'} faces={MONO_FONTS} installed={installed} onPick={(monoFont) => save({ monoFont })} />
      <SettingRow label="Text size">
        {(id) => (
          <>
            <input id={id} type="range" min={-2} max={4} step={1} value={size} onChange={(e) => save({ textSize: Number(e.target.value) })} />
            <span className="font-size-val">{size > 0 ? `+${size}` : size}</span>
          </>
        )}
      </SettingRow>
      <div className="font-preview" aria-hidden>
        <p>The tide is out, so I moved the boat to the dock and left the oars inside.</p>
        <code>row --pace 2:05 --stroke 22</code>
      </div>
    </>
  )
}
