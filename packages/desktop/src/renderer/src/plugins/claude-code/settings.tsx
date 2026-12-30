import { useApp } from '../../context'
import { Sec, type PageProps, type SettingsBlock } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Segmented, Switch } from '../../ui'
import { MergeMethodRow, PullsMoreRows } from '../pulls/PullsSettings'
import { ArchivedSessions } from './ArchivedSessions'
import { ClaudeSetupCard } from './ClaudeSetupCard'
import { useSavedConfig } from './codeConfig'
import { ExtraModelsRow, InSessionRows, LimitRow, LongSessionRows, TerminalRows } from './CodingEngine'
import { ForgeStatus, useForges } from './ForgeStatus'
import { NotifySettings } from './NotifySettings'
import { OutsideAgents } from './OutsideAgents'
import { PlacementSettings } from './PlacementSettings'
import { ProjectDefaults } from './ProjectDefaults'
import { EngineSetupRows, PermissionRows, ReposSettings, SessionHostRows } from './ReposSettings'
import { RowLayoutSettings } from './RowLayoutSettings'
import { SessionListSettings } from './SessionListSettings'
import { ThreadsSettings } from './ThreadsSettings'
import { BranchRows, CommitRows, DiffRows, GlobalSetup, ProactivePanelsRow, RetentionRow, WorktreeRows, WriterRows } from './WorktreeSettings'
import { t } from '../../../../shared/i18n'

/** Sessions > Permissions: how they are asked, and whether one may start work for later. */
function Permissions({ save }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('Permissions')}>
      <PermissionRows />
      <SettingRow setting="health.agent-schedules" label={t('Let coding agents schedule tasks')} desc={t('They run later, unattended.')}>
        <Switch checked={settings.agentSchedules === true} label={t('Let coding agents schedule tasks')} onChange={(v) => void save({ agentSchedules: v })} />
      </SettingRow>
    </Sec>
  )
}

/** A row of another page that leads to one of ours on Sessions. */
function SessionsLink({ label, desc, row }: { label: string; desc: string; row: string }) {
  const { navigate } = useApp()
  return <SettingRow label={label} desc={desc}><Button size="sm" onClick={() => navigate(`settings:coding/sessions#${row}`)}>{t('Open Sessions')}</Button></SettingRow>
}

function InSession({ save }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('In a session')}>
      <SettingRow setting="chat.subagent-click" label={t('Subagents and side chats')} desc={t('Where they open. ⌘/Ctrl-click does the other.')}>
        <Segmented<string> label={t('Subagents and side chats')} value={settings.subagentClick ?? 'tab'} options={[{ value: 'tab', label: t('Side panel') }, { value: 'main', label: t('Main view') }]} onChange={(v) => void save({ subagentClick: v as typeof settings.subagentClick })} />
      </SettingRow>
      <ProactivePanelsRow />
      <SettingRow setting="appearance.composer-context" label={t('Keep branch info visible')} desc={t('Host, workspace and branch under a coding message box.')}>
        <Switch checked={settings.keepComposerContext === true} label={t('Keep branch info visible')} onChange={(v) => void save({ keepComposerContext: v })} />
      </SettingRow>
      <InSessionRows />
    </Sec>
  )
}

function CodeView({ save }: PageProps) {
  const { settings } = useApp()
  return (
    <Sec title={t('Code, diffs and files')}>
      <SettingRow setting="appearance.code-word-wrap" label={t('Wrap long code lines')} desc={t('Everywhere: chats, diffs and files. Off uses the two below.')}>
        <Switch checked={settings.codeWordWrap === true} label={t('Wrap long code lines')} onChange={(v) => void save({ codeWordWrap: v })} />
      </SettingRow>
      <DiffRows />
    </Sec>
  )
}

/** Git host switches and tokens; choices save at once. */
function GitHosts() {
  const { config, err, save } = useSavedConfig()
  const forges = useForges()
  if (!config) return null
  return (
    <Sec title={t('Git hosts')} setting="coding.forges">
      <ForgeStatus info={forges.data} err={forges.err} reload={forges.reload} config={config} onChange={(p) => void save((c) => ({ ...c, ...p }))} />
      {err && <Banner kind="error">{err}</Banner>}
    </Sec>
  )
}

export const settingsPages: Record<string, SettingsBlock> = {
  placement: { page: 'backends', order: 3, Page: () => <PlacementSettings /> },
  // Coding agents: how the CLIs are set up, and who else may drive sessions
  engineSetup: { page: 'coding', group: 'engine-setup', Page: () => <><GlobalSetup /><EngineSetupRows /><ExtraModelsRow /></> },
  outsideAgents: { page: 'coding', order: 50, more: true, Page: () => <OutsideAgents /> },
  claudeSetup: { page: 'coding', order: 60, more: true, Page: () => <ClaudeSetupCard /> },
  // Sessions: how one starts, what it may do, how it behaves, and the list
  newSessions: { page: 'coding/sessions', order: 10, Page: () => <Sec title={t('New sessions')}><ProjectDefaults><LimitRow /><SessionHostRows /></ProjectDefaults></Sec> },
  permissions: { page: 'coding/sessions', order: 20, Page: Permissions },
  inSession: { page: 'coding/sessions', order: 30, Page: InSession },
  list: { page: 'coding/sessions', order: 40, Page: () => <Sec title={t('Sessions list')}><ThreadsSettings /></Sec> },
  longSessions: { page: 'coding/sessions', order: 50, more: true, Page: () => <Sec title={t('Long sessions')}><LongSessionRows /></Sec> },
  listDetails: { page: 'coding/sessions', order: 60, more: true, Page: () => <Sec title={t('Session list details')}><RowLayoutSettings /><SessionListSettings /></Sec> },
  // Projects & Git
  projects: { page: 'coding/git', order: 10, Page: () => (
    <Sec title={t('Projects')} setting="coding.projects">
      <ReposSettings />
      <SessionsLink label={t('Project overrides')} desc={t('One project\'s own merge method, commit wording, submodules and more.')} row="coding.scope" />
    </Sec>
  ) },
  worktrees: { page: 'coding/git', order: 20, Page: () => <Sec title={t('Worktrees')}><WorktreeRows /></Sec> },
  git: { page: 'coding/git', order: 30, Page: () => <Sec title={t('Git and pull requests')}><MergeMethodRow /><CommitRows /></Sec> },
  branches: { page: 'coding/git', order: 40, more: true, Page: () => <Sec title={t('Branches and folders')}><BranchRows /></Sec> },
  review: { page: 'coding/git', order: 50, more: true, Page: () => <Sec title={t('Review and pull requests')}><WriterRows /><PullsMoreRows /></Sec> },
  gitHosts: { page: 'coding/git', order: 60, more: true, Page: () => <GitHosts /> },
  // Diffs & terminal
  view: { page: 'coding/view', order: 10, Page: CodeView },
  terminal: { page: 'coding/view', order: 20, Page: () => <Sec title={t('Terminal')}><TerminalRows /></Sec> },
  // Parts of other pages
  approvals: { page: 'safety', group: 'bots', Page: () => <SessionsLink label={t('Coding sessions')} desc={t('They have their own approvals.')} row="coding.permission-act" /> },
  archive: { page: 'archive', Page: () => <ArchivedSessions /> },
  notify: { page: 'notifications', order: 20, Page: () => <Sec title={t('Coding sessions')}><NotifySettings /></Sec> },
  kept: { page: 'data', group: 'kept', order: 20, Page: () => <RetentionRow /> },
}
