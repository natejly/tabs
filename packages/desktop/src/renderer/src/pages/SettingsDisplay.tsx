import type { Settings as SettingsT } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { FontSample } from '../components/appearance/Samples'
import { useApp } from '../context'
import { MONO_FONTS, UI_FONTS, familyIsMonospace, installedFonts } from '../lib/fonts'
import { Segmented, Switch, type SelectOption } from '../ui'
import { Combobox, Select } from '../ui/Select' // the new one: SelectOption rows, not the legacy string list
import { Sec, type Save } from './common'
import { SettingRow } from './settingRow'
import { LOCALES, t } from '../../../shared/i18n'

const sizes = (lo: number, hi: number): SelectOption[] => Array.from({ length: hi - lo + 1 }, (_, i) => ({ value: String(lo + i), label: `${lo + i} px` }))

/** A font family pick: the common faces plus the installed ones (fixed-width only for code and the terminal). The stored name stays in the list even when it is not installed here. */
function FontPick({ id, label, value, mono, onChange }: { id?: string; label: string; value: string; mono: boolean; onChange: (v: string) => void }) {
  const [installed, setInstalled] = useState<string[]>([])
  useEffect(() => { let on = true; void installedFonts().then((l) => { if (on) setInstalled(mono ? l.filter(familyIsMonospace) : l) }); return () => { on = false } }, [mono])
  const names = [...new Set([...(mono ? MONO_FONTS : UI_FONTS), ...installed, ...(value ? [value] : [])])]
  return <Combobox id={id} label={label} value={value} options={[{ value: '', label: t('Default') }, ...names.map((n) => ({ value: n, label: n }))]} onChange={onChange} />
}

/** Settings > Appearance: chat and preview width, clock, plan bars (T3's Interface group). `children` lead the section. */
export function LayoutSection({ save, children }: { save: Save; children?: ReactNode }) {
  const { settings: s, devMode } = useApp()
  return (
    <Sec title={t('Layout')}>
      {children}
      <SettingRow setting="appearance.language" label={t('Language')} desc={t('The language of menus, Settings and the Library. System follows your computer; anything not translated yet stays in English.')}>
        {(id) => <Combobox id={id} label={t('Language')} value={s.language ?? 'system'} options={[{ value: 'system', label: t('System default') }, ...LOCALES.filter((l) => !l.pseudo || devMode || s.language === l.id).map((l) => ({ value: l.id, label: l.name }))]} onChange={(v) => void save({ language: v as SettingsT['language'] })} />}
      </SettingRow>
      <SettingRow setting="appearance.chat-width" label={t('Chat width')} desc={t('How wide the conversation column gets. Full fills the pane.')}>
        <Segmented<string> label={t('Chat width')} value={s.chatWidth ?? 'default'} options={[{ value: 'narrow', label: t('Narrow') }, { value: 'default', label: t('Comfortable') }, { value: 'wide', label: t('Wide') }, { value: 'full', label: t('Full') }]} onChange={(v) => void save({ chatWidth: v as SettingsT['chatWidth'] })} />
      </SettingRow>
      <SettingRow setting="appearance.html-preview-width" label={t('HTML preview width')} desc={t('Pages a Bot shows in the chat: as wide as the chat, wider, or the full pane.')}>
        <Segmented<string> label={t('HTML preview width')} value={s.htmlPreviewWidth ?? 'chat'} options={[{ value: 'chat', label: t('Match chat') }, { value: 'wide', label: t('Wide') }, { value: 'full', label: t('Full') }]} onChange={(v) => void save({ htmlPreviewWidth: v as SettingsT['htmlPreviewWidth'] })} />
      </SettingRow>
      <SettingRow setting="appearance.shared-panel-width" label={t('One panel width for all Bots')} desc={t('Keep the side panel the same width when you switch Bots, instead of bringing back each Bot\'s own.')}>
        <Switch checked={s.sharedPanelWidth === true} label={t('One panel width for all Bots')} onChange={(v) => void save({ sharedPanelWidth: v })} />
      </SettingRow>
      <SettingRow setting="appearance.composer-context" label={t('Keep composer context visible')} desc={t("Keep a coding session's host, workspace and branch controls under the message box.")}>
        <Switch checked={s.keepComposerContext === true} label={t('Keep composer context visible')} onChange={(v) => void save({ keepComposerContext: v })} />
      </SettingRow>
      <SettingRow setting="appearance.timestamp-format" label={t('Time format')} desc={t('The clock in message times, notices and lists. System follows your computer.')}>
        <Segmented<string> label={t('Time format')} value={s.timestampFormat ?? 'system'} options={[{ value: 'system', label: t('System') }, { value: '12h', label: t('12-hour') }, { value: '24h', label: t('24-hour') }]} onChange={(v) => void save({ timestampFormat: v as SettingsT['timestampFormat'] })} />
      </SettingRow>
      <SettingRow setting="appearance.usage-shows" label={t('Usage bars show')} desc={t('Plan limits as what is left or what is used.')}>
        <Segmented<string> label={t('Usage bars show')} value={s.usageShows ?? 'used'} options={[{ value: 'used', label: t('Used') }, { value: 'remaining', label: t('Remaining') }]} onChange={(v) => void save({ usageShows: v as SettingsT['usageShows'] })} />
      </SettingRow>
      <SettingRow setting="appearance.env-badge" label={t('Dev and Nightly marker')} desc={t('Tell a development or nightly build from the release: a version pill, the window artwork, or nothing.')}>
        <Segmented<string> label={t('Dev and Nightly marker')} value={s.envBadge ?? 'pill'} options={[{ value: 'pill', label: t('Version pill') }, { value: 'artwork', label: t('Artwork') }, { value: 'none', label: t('None') }]} onChange={(v) => void save({ envBadge: v as SettingsT['envBadge'] })} />
      </SettingRow>
    </Sec>
  )
}

const FONT_PICK: Record<string, string> = { system: 'system', inter: 'system', serif: 'serif', mono: 'mono' } // 'inter' is a legacy stored value: it shows as the system font

/** Settings > Appearance: fonts and sizes, with a sample of the result (T3's Typography group; the interface size is Text size). */
export function TypographySection({ save }: { save: Save }) {
  const { settings: s } = useApp()
  const sep = s.separateFonts === true
  return (
    <Sec title={t('Typography')}>
      <FontSample terminal={sep} />
      <SettingRow setting="appearance.font" label={t('Font')}>
        {(id) => (
          <Select id={id} label={t('Font')} value={FONT_PICK[s.fontFamily ?? 'system']!} options={[{ value: 'system', label: t('System font') }, { value: 'serif', label: t('Serif') }, { value: 'mono', label: t('Monospace') }]} onChange={(v) => void save({ fontFamily: v as SettingsT['fontFamily'] })} />
        )}
      </SettingRow>
      <SettingRow setting="appearance.text-size" label={t('Text size')}>
        <Segmented<string> label={t('Text size')} value={s.density ?? 'default'} options={[{ value: 'compact', label: t('Small') }, { value: 'default', label: t('Default') }, { value: 'comfortable', label: t('Large') }]} onChange={(v) => void save({ density: v as SettingsT['density'] })} />
      </SettingRow>
      <SettingRow setting="appearance.separate-fonts" label={t('Separate fonts')} desc={t('Off: the prompt box follows the interface font, and code and the terminal share one monospace font. On: pick all three.')}>
        <Switch checked={sep} label={t('Separate fonts')} onChange={(v) => void save({ separateFonts: v })} />
      </SettingRow>
      <SettingRow setting="appearance.prompt-font-size" label={t('Prompt text size')} desc={t('The message box. 15 px is the default.')}>
        {(id) => <Combobox id={id} label={t('Prompt text size')} value={String(s.promptFontSize ?? 15)} options={sizes(12, 20)} onChange={(v) => void save({ promptFontSize: Number(v) })} />}
      </SettingRow>
      {sep && (
        <SettingRow setting="appearance.prompt-font-family" label={t('Prompt font')}>
          {(id) => <FontPick id={id} label={t('Prompt font')} value={s.promptFontFamily ?? ''} mono={false} onChange={(v) => void save({ promptFontFamily: v })} />}
        </SettingRow>
      )}
      <SettingRow setting="appearance.code-font-size" label={t('Code text size')} desc={t('Code blocks, diffs and file previews. 13 px is the default.')}>
        {(id) => <Combobox id={id} label={t('Code text size')} value={String(s.codeFontSize ?? 13)} options={sizes(10, 18)} onChange={(v) => void save({ codeFontSize: Number(v) })} />}
      </SettingRow>
      <SettingRow setting="appearance.code-font-family" label={t('Code font')} desc={t('Fixed-width fonts only.')}>
        {(id) => <FontPick id={id} label={t('Code font')} value={s.codeFontFamily ?? ''} mono onChange={(v) => void save({ codeFontFamily: v })} />}
      </SettingRow>
      {sep && (
        <SettingRow setting="appearance.terminal-font-family" label={t('Terminal font')} desc={t('Applies to terminals opened after the change. Fixed-width fonts only.')}>
          {(id) => <FontPick id={id} label={t('Terminal font')} value={s.terminalFontFamily ?? ''} mono onChange={(v) => void save({ terminalFontFamily: v })} />}
        </SettingRow>
      )}
      <SettingRow setting="appearance.font-smoothing" label={t('Smooth text')} desc={t('Antialiased text on macOS. Off uses the system\'s own rendering, which looks bolder on some screens.')}>
        <Switch checked={s.fontSmoothing !== false} label={t('Smooth text')} onChange={(v) => void save({ fontSmoothing: v })} />
      </SettingRow>
      <SettingRow setting="appearance.code-word-wrap" label={t('Wrap long code lines')} desc={t('Where code blocks, diffs and file previews start. Each one still has its own Wrap switch.')}>
        <Switch checked={s.codeWordWrap === true} label={t('Wrap long code lines')} onChange={(v) => void save({ codeWordWrap: v })} />
      </SettingRow>
    </Sec>
  )
}

/** Settings > Chat > Screen reader: what a screen reader hears from the open chat, and the window title. */
export function ScreenReaderSection({ save }: { save: Save }) {
  const { settings: s } = useApp()
  return (
    <Sec title={t('Screen reader')}>
      <SettingRow setting="chat.screen-reader" label={t('Screen reader announcements')} desc={t('Status only says Working, Needs approval and Done. Status and messages also reads each message a Bot finishes before its last one. Everything adds each step. Reasoning is never read.')}>
        <Segmented<string> label={t('Screen reader announcements')} value={s.screenReaderAnnouncements ?? 'status'} options={[{ value: 'status', label: t('Status only') }, { value: 'messages', label: t('Status and messages') }, { value: 'everything', label: t('Everything') }]} onChange={(v) => void save({ screenReaderAnnouncements: v as SettingsT['screenReaderAnnouncements'] })} />
      </SettingRow>
      <SettingRow setting="chat.screen-reader-title" label={t('Screen reader window title')} desc={t('Start the window title with the chat\'s status, like Needs approval, and its name, so a screen reader reads them first when you switch apps. Taskbars and screen sharing see it too.')}>
        <Switch checked={s.screenReaderWindowTitle === true} label={t('Screen reader window title')} onChange={(v) => void save({ screenReaderWindowTitle: v })} />
      </SettingRow>
    </Sec>
  )
}
