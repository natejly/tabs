import type { AppRow, CodeSummary } from '@boathouse/protocol'
import { useApp } from '../../context'
import { Button } from '../../ui/index'
import { t } from '../../../../shared/i18n'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { useCode } from '../coding/hooks'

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
      <CodingSettingsLink />
    </div>
  )
}

/** The settings themselves are on their own page. */
function CodingSettingsLink() {
  const { navigate } = useApp()
  return <div><Button type="button" onClick={() => navigate('settings:coding')}>{t('Coding settings')}</Button></div>
}
