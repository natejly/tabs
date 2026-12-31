import type { Settings as SettingsT } from '@tabs/protocol'
import { useApp } from '../context'
import { toolCalls, toolCallsPatch, zenPatch, type ToolCalls, type ToolSurface } from '../lib/visibility'
import { Segmented, Switch } from '../ui'
import { PageSections } from './blocks'
import { Sec, type PageProps, type Save } from './common'
import { ScreenReaderSection } from './SettingsDisplay'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

/** Settings > Chat: how chats read and how the message box works. */
export function ChatPage(props: PageProps) {
  const { save } = props
  return <PageSections page="chat" {...props} own={[
    { order: 10, node: <Replies save={save} /> },
    { order: 20, node: <Composer save={save} /> },
    { order: 30, node: <ScreenReaderSection save={save} /> },
    { order: 40, more: true, node: <Typing save={save} /> },
    { order: 50, more: true, node: <BotChats save={save} /> },
  ]} />
}

/** What a transcript shows while and after a reply runs. */
function Replies({ save }: { save: Save }) {
  const { settings } = useApp()
  const toolCallOptions = [{ value: 'all', label: t('All') }, { value: 'failures', label: t('Failures only') }, { value: 'hidden', label: t('Hidden') }]
  const calls = (where: ToolSurface, label: string) => <Segmented<string> label={label} value={toolCalls(settings, where)} options={toolCallOptions} onChange={(v) => void save(toolCallsPatch(where, v as ToolCalls))} />
  return (
    <Sec title={t('Replies and tool calls')}>
      <SettingRow setting="chat.response-streaming" label={t('Show replies')} desc={t('Coding sessions write live unless this is By paragraph.')}>
        <Segmented<string> label={t('Show replies')} value={settings.responseStreaming ?? 'full'} options={[{ value: 'full', label: t('When finished') }, { value: 'paragraph', label: t('By paragraph') }]} onChange={(v) => void save({ responseStreaming: v as SettingsT['responseStreaming'] })} />
      </SettingRow>
      <SettingRow setting="appearance.bot-tool-calls" label={t('Tool calls in Bot chats')} desc={t('Approvals, questions and errors always show.')}>
        {calls('bot', t('Tool calls in Bot chats'))}
      </SettingRow>
      <SettingRow setting="appearance.code-tool-calls" label={t('Tool calls in coding sessions')} desc={t('The commands and edits a session runs.')}>
        {calls('code', t('Tool calls in coding sessions'))}
      </SettingRow>
      <SettingRow setting="chat.tool-call-filter" label={t('Zen mode')} desc={t('Only your messages and each final reply.')}>
        <Switch checked={settings.toolCallFilter === 'zen'} label={t('Zen mode')} onChange={(v) => void save(zenPatch(settings, v))} />
      </SettingRow>
    </Sec>
  )
}

/** The message box. */
function Composer({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <Sec title={t('Composer')}>
      <SettingRow setting="chat.composer-controls" label={t('Message box')} desc={t('Simple is one line, with context in the + menu. Mode and model show in both.')}>
        <Segmented<string> label={t('Message box')} value={settings.composerControls ?? 'simple'} options={[{ value: 'simple', label: t('Simple') }, { value: 'full', label: t('Full') }]} onChange={(v) => void save({ composerControls: v as SettingsT['composerControls'] })} />
      </SettingRow>
      <SettingRow setting="chat.send-shortcut" label={t('Send shortcut')} desc={t('Shift+Enter always adds a new line.')}>
        <Segmented<string> label={t('Send shortcut')} value={settings.sendShortcut ?? 'enter'} options={[{ value: 'enter', label: t('Enter') }, { value: 'modMultiline', label: t('⌘/Ctrl+Enter for multi-line') }, { value: 'mod', label: t('Always ⌘/Ctrl+Enter') }]} onChange={(v) => void save({ sendShortcut: v as SettingsT['sendShortcut'] })} />
      </SettingRow>
      <SettingRow setting="chat.follow-up" label={t('Follow-ups while a reply runs')} desc={t('Steer joins the running reply; Queue waits for it.')}>
        <Segmented<string> label={t('Follow-ups while a reply runs')} value={settings.followUpDefault ?? 'steer'} options={[{ value: 'steer', label: t('Steer') }, { value: 'queue', label: t('Queue') }]} onChange={(v) => void save({ followUpDefault: v as SettingsT['followUpDefault'] })} />
      </SettingRow>
    </Sec>
  )
}

/** What the message box does with what you type or paste. */
function Typing({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <Sec title={t('Typing and pasting')}>
      <SettingRow setting="chat.rich-composer" label={t('Rich text composer')} desc={t('Show Markdown formatting as you type.')}>
        <Switch checked={settings.richComposer === true} label={t('Rich text composer')} onChange={(v) => void save({ richComposer: v })} />
      </SettingRow>
      <SettingRow setting="chat.large-paste" label={t('Attach large pastes')} desc={t('Long pastes become a text file. ⌘/Ctrl+Shift+V pastes inline.')}>
        <Switch checked={settings.largePasteAttach !== false} label={t('Attach large pastes')} onChange={(v) => void save({ largePasteAttach: v })} />
      </SettingRow>
      <SettingRow setting="chat.secret-paste" label={t('Protect pasted API keys')} desc={t('Saves them to the vault instead of sending them.')}>
        <Switch checked={settings.secretPasteGuard !== false} label={t('Protect pasted API keys')} onChange={(v) => void save({ secretPasteGuard: v })} />
      </SettingRow>
      <SettingRow setting="chat.resize-images" label={t('Resize images')} desc={t('Shrink images sent to Bots to 2000 px.')}>
        <Switch checked={settings.resizeImages !== false} label={t('Resize images')} onChange={(v) => void save({ resizeImages: v })} />
      </SettingRow>
      <SettingRow setting="chat.slash-skills" label={t('Skills in the slash menu')} desc={t('Type / to see the Bot\'s skills.')}>
        <Switch checked={settings.slashSkills !== false} label={t('Skills in the slash menu')} onChange={(v) => void save({ slashSkills: v })} />
      </SettingRow>
    </Sec>
  )
}

/** Bot chats only; sessions have their own page. */
function BotChats({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <Sec title={t('Bot chats')}>
      <SettingRow setting="chat.open-last-message" label={t('Open chats at your last message')} desc={t('Instead of at the newest reply.')}>
        <Switch checked={settings.openAtLastMessage === true} label={t('Open chats at your last message')} onChange={(v) => void save({ openAtLastMessage: v })} />
      </SettingRow>
    </Sec>
  )
}
