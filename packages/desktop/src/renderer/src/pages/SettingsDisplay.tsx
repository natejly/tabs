import type { Settings as SettingsT } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { MONO_FONTS, UI_FONTS, familyIsMonospace, installedFonts } from '../lib/fonts'
import { Combobox, Segmented, Switch, type SelectOption } from '../ui'
import { Sec, type Save } from './common'
import { SettingRow } from './settingRow'

const sizes = (lo: number, hi: number): SelectOption[] => Array.from({ length: hi - lo + 1 }, (_, i) => ({ value: String(lo + i), label: `${lo + i} px` }))

/** A font family pick: the common faces plus the installed ones (fixed-width only for code and the terminal). The stored name stays in the list even when it is not installed here. */
function FontPick({ id, label, value, mono, onChange }: { id?: string; label: string; value: string; mono: boolean; onChange: (v: string) => void }) {
  const [installed, setInstalled] = useState<string[]>([])
  useEffect(() => { let on = true; void installedFonts().then((l) => { if (on) setInstalled(mono ? l.filter(familyIsMonospace) : l) }); return () => { on = false } }, [mono])
  const names = [...new Set([...(mono ? MONO_FONTS : UI_FONTS), ...installed, ...(value ? [value] : [])])]
  return <Combobox id={id} label={label} value={value} options={[{ value: '', label: 'Default' }, ...names.map((n) => ({ value: n, label: n }))]} onChange={onChange} />
}

/** Settings > Appearance: chat and preview width, clock, plan bars, panel motion, typography (T3's Interface and Typography groups; the interface size is Text size). */
export function DisplaySections({ save }: { save: Save }) {
  const { settings: s } = useApp()
  const sep = s.separateFonts === true
  return (
    <>
    <Sec title="Layout">
      <SettingRow setting="appearance.chat-width" label="Chat width" desc="How wide the conversation column gets. Full fills the pane.">
        <Segmented<string> label="Chat width" value={s.chatWidth ?? 'default'} options={[{ value: 'narrow', label: 'Narrow' }, { value: 'default', label: 'Comfortable' }, { value: 'wide', label: 'Wide' }, { value: 'full', label: 'Full' }]} onChange={(v) => void save({ chatWidth: v as SettingsT['chatWidth'] })} />
      </SettingRow>
      <SettingRow setting="appearance.html-preview-width" label="HTML preview width" desc="Pages a Bot shows in the chat: as wide as the chat, wider, or the full pane.">
        <Segmented<string> label="HTML preview width" value={s.htmlPreviewWidth ?? 'chat'} options={[{ value: 'chat', label: 'Match chat' }, { value: 'wide', label: 'Wide' }, { value: 'full', label: 'Full' }]} onChange={(v) => void save({ htmlPreviewWidth: v as SettingsT['htmlPreviewWidth'] })} />
      </SettingRow>
      <SettingRow setting="appearance.panel-animation" label="Panel animation" desc="How long the side panel takes to open and close. 0 shows it at once; the system's reduced-motion setting always does.">
        <span className="g-opacity"><input type="range" min={0} max={400} step={25} value={s.panelAnimationMs ?? 200} aria-label="Panel animation" onChange={(e) => void save({ panelAnimationMs: Number(e.target.value) })} /><span aria-hidden>{s.panelAnimationMs ?? 200} ms</span></span>
      </SettingRow>
      <SettingRow setting="appearance.shared-panel-width" label="One panel width for all Bots" desc="Keep the side panel the same width when you switch Bots, instead of bringing back each Bot's own.">
        <Switch checked={s.sharedPanelWidth === true} label="One panel width for all Bots" onChange={(v) => void save({ sharedPanelWidth: v })} />
      </SettingRow>
      <SettingRow setting="appearance.timestamp-format" label="Time format" desc="The clock in message times, notices and lists. System follows your computer.">
        <Segmented<string> label="Time format" value={s.timestampFormat ?? 'system'} options={[{ value: 'system', label: 'System' }, { value: '12h', label: '12-hour' }, { value: '24h', label: '24-hour' }]} onChange={(v) => void save({ timestampFormat: v as SettingsT['timestampFormat'] })} />
      </SettingRow>
      <SettingRow setting="appearance.usage-shows" label="Usage bars show" desc="Plan limits as what is left or what is used.">
        <Segmented<string> label="Usage bars show" value={s.usageShows ?? 'used'} options={[{ value: 'used', label: 'Used' }, { value: 'remaining', label: 'Remaining' }]} onChange={(v) => void save({ usageShows: v as SettingsT['usageShows'] })} />
      </SettingRow>
      <SettingRow setting="appearance.env-badge" label="Dev and Nightly marker" desc="Tell a development or nightly build from the release: a version pill, the window artwork, or nothing.">
        <Segmented<string> label="Dev and Nightly marker" value={s.envBadge ?? 'pill'} options={[{ value: 'pill', label: 'Version pill' }, { value: 'artwork', label: 'Artwork' }, { value: 'none', label: 'None' }]} onChange={(v) => void save({ envBadge: v as SettingsT['envBadge'] })} />
      </SettingRow>
    </Sec>
    <Sec title="Typography">
      <SettingRow setting="appearance.separate-fonts" label="Separate fonts" desc="Off: the prompt box follows the interface font, and code and the terminal share one monospace font. On: pick all three.">
        <Switch checked={sep} label="Separate fonts" onChange={(v) => void save({ separateFonts: v })} />
      </SettingRow>
      <SettingRow setting="appearance.prompt-font-size" label="Prompt text size" desc="The message box. 15 px is the default.">
        {(id) => <Combobox id={id} label="Prompt text size" value={String(s.promptFontSize ?? 15)} options={sizes(12, 20)} onChange={(v) => void save({ promptFontSize: Number(v) })} />}
      </SettingRow>
      {sep && (
        <SettingRow setting="appearance.prompt-font-family" label="Prompt font">
          {(id) => <FontPick id={id} label="Prompt font" value={s.promptFontFamily ?? ''} mono={false} onChange={(v) => void save({ promptFontFamily: v })} />}
        </SettingRow>
      )}
      <SettingRow setting="appearance.code-font-size" label="Code text size" desc="Code blocks, diffs and file previews. 13 px is the default.">
        {(id) => <Combobox id={id} label="Code text size" value={String(s.codeFontSize ?? 13)} options={sizes(10, 18)} onChange={(v) => void save({ codeFontSize: Number(v) })} />}
      </SettingRow>
      <SettingRow setting="appearance.code-font-family" label="Code font" desc="Fixed-width fonts only.">
        {(id) => <FontPick id={id} label="Code font" value={s.codeFontFamily ?? ''} mono onChange={(v) => void save({ codeFontFamily: v })} />}
      </SettingRow>
      {sep && (
        <SettingRow setting="appearance.terminal-font-family" label="Terminal font" desc="Applies to terminals opened after the change. Fixed-width fonts only.">
          {(id) => <FontPick id={id} label="Terminal font" value={s.terminalFontFamily ?? ''} mono onChange={(v) => void save({ terminalFontFamily: v })} />}
        </SettingRow>
      )}
      <SettingRow setting="appearance.font-smoothing" label="Smooth text" desc="Antialiased text on macOS. Off uses the system's own rendering, which looks bolder on some screens.">
        <Switch checked={s.fontSmoothing !== false} label="Smooth text" onChange={(v) => void save({ fontSmoothing: v })} />
      </SettingRow>
      <SettingRow setting="appearance.code-word-wrap" label="Wrap long code lines" desc="Where code blocks, diffs and file previews start. Each one still has its own Wrap switch.">
        <Switch checked={s.codeWordWrap === true} label="Wrap long code lines" onChange={(v) => void save({ codeWordWrap: v })} />
      </SettingRow>
    </Sec>
    </>
  )
}

/** Settings > Chat > Screen reader: what a screen reader hears from the open chat, and the window title. */
export function ScreenReaderSection({ save }: { save: Save }) {
  const { settings: s } = useApp()
  return (
    <Sec title="Screen reader">
      <SettingRow setting="chat.screen-reader" label="Screen reader announcements" desc="Status only says Working, Needs approval and Done. Status and messages also reads each message a Bot finishes before its last one. Everything adds each step. Reasoning is never read.">
        <Segmented<string> label="Screen reader announcements" value={s.screenReaderAnnouncements ?? 'status'} options={[{ value: 'status', label: 'Status only' }, { value: 'messages', label: 'Status and messages' }, { value: 'everything', label: 'Everything' }]} onChange={(v) => void save({ screenReaderAnnouncements: v as SettingsT['screenReaderAnnouncements'] })} />
      </SettingRow>
      <SettingRow setting="chat.screen-reader-title" label="Screen reader window title" desc="Start the window title with the chat's status, like Needs approval, and its name, so a screen reader reads them first when you switch apps. Taskbars and screen sharing see it too.">
        <Switch checked={s.screenReaderWindowTitle === true} label="Screen reader window title" onChange={(v) => void save({ screenReaderWindowTitle: v })} />
      </SettingRow>
    </Sec>
  )
}
