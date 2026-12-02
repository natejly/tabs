import { useState } from 'react'
import type { BoxAct, BoxMode } from '../lib/openBox'
import { useApp } from '../context'
import { NewTabPage } from './NewTabPage'

/** Dev only (`#newtab-harness`, or `#newtab-harness=<botId>`): the New tab page filling the window with a log of what was picked, for the spec and screenshots until the `newtab` kind is wired into the Stage. */
export function NewTabHarness() {
  const { agents, selected } = useApp()
  const [log, setLog] = useState<string[]>([])
  const [, want] = /^#newtab-harness(?:=(.+))?$/.exec(typeof location === 'undefined' ? '' : location.hash) ?? []
  const bot = agents.find((a) => a.id === want) ?? selected ?? agents.find((a) => a.isMain) ?? agents[0]
  if (typeof location === 'undefined' || !location.hash.startsWith('#newtab-harness') || !bot) return null
  const onPick = (act: BoxAct, mode: BoxMode) => setLog((l) => [...l, `${mode} ${act.do}${'url' in act && act.url ? ` ${act.url}` : ''}${'text' in act ? ` ${act.text}` : ''}${'item' in act ? ` ${act.item.ref}` : ''}`])
  return (
    <div className="ntp-harness" data-testid="newtab-harness" style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'var(--bg)', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}><NewTabPage botId={bot.id} onPick={onPick} onClose={() => setLog((l) => [...l, 'close'])} /></div>
      <output data-testid="newtab-log" style={{ display: 'none' }}>{log.join('\n')}</output>
    </div>
  )
}
