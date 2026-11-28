import type { AppRow } from '@boathouse/protocol'
import { useApp } from '../../context'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { ReposSettings } from './ReposSettings'
import { useCode } from '../coding/hooks'
import { NotifySettings } from './NotifySettings'
import { WorktreeSettings } from './WorktreeSettings'
import { OutsideAgents } from './OutsideAgents'

/** The Claude Code app's page. Repo settings are Dev mode only. Your Bot starts sessions from chat. */
export function CodeAppView({ plugin }: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { devMode } = useApp()
  const on = plugin.enabledGlobally && useDesktopPlugins().enabled.includes('coding')
  if (!on) return null
  return (
    <div className="stack gap-4">
      <section className="card row gap">
        <span className="grow">{devMode && s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Your Bot starts Claude Code sessions from chat.'}</span>
      </section>
      <NotifySettings />
      <WorktreeSettings />
      <OutsideAgents />
      {devMode && <ReposSettings />}
    </div>
  )
}
CodeAppView.showWhenNotReady = true
