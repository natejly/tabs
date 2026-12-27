import type { ReactNode } from 'react'
import { Sec } from '../../pages/common'
import { ClaudeSetupCard } from './ClaudeSetupCard'
import { LimitRow, SessionMoreRows, TerminalRows } from './CodingEngine'
import { useSavedConfig } from './codeConfig'
import { ForgeStatus, useForges } from './ForgeStatus'
import { NotifySettings } from './NotifySettings'
import { OutsideAgents } from './OutsideAgents'
import { ProjectDefaults } from './ProjectDefaults'
import { EngineSetupRows, PermissionRows, ReposSettings } from './ReposSettings'
import { RowLayoutSettings } from './RowLayoutSettings'
import { SessionListSettings } from './SessionListSettings'
import { ThreadsSettings } from './ThreadsSettings'
import { BranchRows, CommitRows, DiffRows, GlobalSetup, WorktreeRows, WriterRows } from './WorktreeSettings'
import { MergeMethodRow, PullsMoreRows } from '../pulls/PullsSettings'
import { Banner } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The everyday coding session settings, in small titled groups. */
export function CodingSettings() {
  return (
    <>
      <Sec title={t('Projects')}><ReposSettings /></Sec>
      <Sec title={t('New sessions')}><ProjectDefaults><LimitRow /></ProjectDefaults></Sec>
      <Sec title={t('Permissions')}><PermissionRows /></Sec>
      <Sec title={t('Notifications')}><NotifySettings /></Sec>
      <Sec title={t('Git and pull requests')}><MergeMethodRow /><CommitRows /></Sec>
      <Sec title={t('Worktrees')}><WorktreeRows /></Sec>
      <Sec title={t('Sessions list')}><ThreadsSettings /></Sec>
      <Sec title={t('Diffs and files')}><DiffRows /></Sec>
    </>
  )
}

/** Git host switches and tokens; choices save at once. */
function SourceControl() {
  const { config, err, save } = useSavedConfig()
  const forges = useForges()
  if (!config) return null
  return (
    <>
      <ForgeStatus info={forges.data} err={forges.err} reload={forges.reload} config={config} onChange={(p) => void save((c) => ({ ...c, ...p }))} />
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Everything rarely changed: the inside of the page's one "More" group. `engines` (cards) and `linked` (whole sections) are what other plugins add; `children` their blocks. */
export function CodingMore({ engines, linked, children }: { engines?: ReactNode; linked?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <Sec title={t('Engine setup')}><GlobalSetup /><EngineSetupRows />{engines}</Sec>
      <Sec title={t('Session behaviour')}><SessionMoreRows /></Sec>
      <Sec title={t('Terminal')}><TerminalRows /></Sec>
      <Sec title={t('Branches and folders')}><BranchRows /></Sec>
      <Sec title={t('Review and pull requests')}><WriterRows /><PullsMoreRows /></Sec>
      <Sec title={t('Git hosts')}><SourceControl /></Sec>
      {children}
      <Sec title={t('Session list details')}><RowLayoutSettings /><SessionListSettings /></Sec>
      {linked}
      <OutsideAgents />
      <ClaudeSetupCard />
    </>
  )
}
