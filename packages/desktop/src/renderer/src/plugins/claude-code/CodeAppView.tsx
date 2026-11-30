import type { AppRow } from '@boathouse/protocol'
import { useApp } from '../../context'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { ReposSettings } from './ReposSettings'
import { useCode, useCodeConfig } from '../coding/hooks'
import { NewSessionForm } from '../coding/SessionExtras'
import { codeApi } from './api'

/** The Claude Code app's page: start a session yourself, or let your Bot start them from chat. Settings show for everyone. */
export function CodeAppView({ plugin }: { plugin: AppRow; onChanged(): void }) {
  const { summary: s } = useCode()
  const { devMode, agents } = useApp()
  const { config: cfg } = useCodeConfig()
  const on = plugin.enabledGlobally && useDesktopPlugins().enabled.includes('coding')
  if (!on) return null
  return (
    <div className="stack gap-4">
      <section className="card row gap">
        <span className="grow">{s ? `${s.active} running, ${s.queued} queued${s.waiting ? `, ${s.waiting} waiting for you` : ''}` : 'Start a session here, or ask your Bot in chat.'}</span>
      </section>
      <section className="card"><NewSessionForm repos={cfg?.repos ?? []} bots={agents} onStart={(b) => codeApi.create(b)} /></section>
      <ReposSettings />{devMode ? null : null}
    </div>
  )
}
CodeAppView.showWhenNotReady = true
