import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import type { TabViewProps } from '../../../lib/tabKinds'
import { Banner } from '../../../ui'
import { TermPane } from './TermPane'
import { ensureHomeShell, HOME } from './homeShell'
import { viewApi } from './viewApi'
import { t } from '../../../../../shared/i18n'

const noop = () => {}

/** The `terminal` tab: an owner login shell in the home folder (the New tab's "New terminal"). Closing the tab kills the shell (kind.tsx onClose). */
export function TerminalTab({ tab, focused }: TabViewProps) {
  const [sid, setSid] = useState<string>()
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { let dead = false; ensureHomeShell(tab.ref).then((id) => { if (!dead) setSid(id) }, (e) => { if (!dead) setErr(errText(e)) }); return () => { dead = true } }, [tab.ref])
  useEffect(() => { if (focused && sid) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus()) }, [focused, sid])
  const load = useCallback((after: number) => viewApi.shellTerm(HOME, sid!, after), [sid])
  const sock = useCallback(() => viewApi.shellSocket(HOME, sid!), [sid])
  return (
    <div ref={box} className="wb-item" data-testid="terminal-tab" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {sid && <div className="tv-pane" style={{ flex: 1, minHeight: 0 }}><TermPane key={sid} label={t('Terminal')} load={load} open={sock} onData={noop} onResize={noop} /></div>}
    </div>
  )
}
