import type { AppRow, CodeSummary } from '@boathouse/protocol'
import { useApp } from '../../context'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { ReposSettings } from './ReposSettings'
import { useCode } from '../coding/hooks'
import { NotifySettings } from './NotifySettings'
import { RowLayoutSettings } from './RowLayoutSettings'
import { ProjectDefaults } from './ProjectDefaults'
import { ThreadsSettings } from './ThreadsSettings'
import { SessionListSettings } from './SessionListSettings'
import { WorktreeSettings } from './WorktreeSettings'
import { PullsSettings } from '../pulls/PullsSettings'
import { OutsideAgents } from './OutsideAgents'
import { ClaudeSetupCard } from './ClaudeSetupCard'

/** The Claude Code app's page. Your Bot starts sessions from chat. */
export function CodeAppView({ plugin }: { plugin: AppRow; onChanged(): void }) {
  const { summary } = useCode()
  const { devMode } = useApp()
  const { enabled } = useDesktopPlugins() // called before any return, so the hook order never changes
  if (!plugin.enabledGlobally || !enabled.includes('coding')) return null
  return <CodeAppPage devMode={devMode} summary={summary} />
}
CodeAppView.showWhenNotReady = true

/** The session counts are diagnostics, so they wait for Dev mode. */
export const codeAppStatus = (devMode: boolean, s: CodeSummary | null): string =>
  devMode && s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Your Bot starts Claude Code sessions from chat.'

/** The page apart from its stores, so a test can render it. Settings and Claude Code's own setup are for everyone; Dev mode changes only the status line. */
export function CodeAppPage({ devMode, summary }: { devMode: boolean; summary: CodeSummary | null }) {
  return (
    <div className="stack gap-4">
      <section className="card row gap">
        <span className="grow">{codeAppStatus(devMode, summary)}</span>
      </section>
      <NotifySettings />
      <RowLayoutSettings />
      <ProjectDefaults />
      <ThreadsSettings />
      <SessionListSettings />
      <WorktreeSettings />
      <PullsSettings />
      <OutsideAgents />
      <ReposSettings />
      <ClaudeSetupCard />
    </div>
  )
}
