import { ACT_ON_OWN_CONFIRMATION_COPY, needsActConfirmation, PERMISSION_STEPS, type CodeSession, type PermissionStep } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../../../api'
import { useApp } from '../../../context'
import { modeOf, modePatch, type ComposerMode } from '../../../lib/composerMode'
import { askConfirm, Button, Menu, Tip, type MenuEntry } from '../../../ui'
import { composerActions } from './index'
import { enforcesAsk } from './model'
import { tabApi } from './api'

/** Permission chip: the owning Bot's own three steps (the gate reads the Bot's autonomy). An engine that cannot enforce Ask shows who decides instead. */
function PermissionChip({ s }: { s: CodeSession }) {
  const { agents, settings, refreshAgents } = useApp()
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const [picked, setPicked] = useState<PermissionStep | undefined>() // the answer to our own change, until the session read catches up
  useEffect(() => setPicked(undefined), [s.startMode])
  if (!enforcesAsk(s)) return <Tip label="This agent decides what to ask. Boathouse cannot make it ask first."><Button variant="ghost" size="sm" className="ct-perm" aria-label="Agent decides what to ask">Agent decides</Button></Tip>
  const me = agents.find((a) => a.id === s.agentId)
  const own = picked ?? s.startMode // an owner-started session carries the mode picked on the New tab: the chip is about this session, not the home Bot
  const mode: ComposerMode = own ?? modeOf(me, settings.autonomy)
  const label = mode === 'skip' ? 'Skip permissions' : PERMISSION_STEPS.find((p) => p.id === mode)!.label
  const pick = async (m: PermissionStep) => {
    if (m === mode) return
    if (needsActConfirmation(mode === 'skip' ? 'act' : mode, m) && !(await askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' }))) return
    try {
      if (own) setPicked((await tabApi.setMode(s.id, m)).startMode)
      else { await api.updateAgent(s.agentId, modePatch(m)); await refreshAgents() }
      setErr(null)
    } catch (e) { setErr(errText(e)) }
  }
  const items: MenuEntry[] = PERMISSION_STEPS.map((p): MenuEntry => ({ label: p.label, desc: p.desc, checked: mode === p.id, onSelect: () => void pick(p.id) }))
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" className="ct-perm" aria-label={`Permission: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}</Button>
      {err && <span className="error-text ct-err truncate">{err}</span>}
      {open && <Menu anchor={btn} side="top" align="start" label="Permission" items={items} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Send or steer, any time: the starting Bot may be sending too. Enter sends (queues while a turn runs), ⌘Enter steers. */
export function CodeComposer({ s, queued, onSend, busy }: {
  s: CodeSession; queued: number
  onSend(text: string, steer: boolean): Promise<boolean>; busy: boolean
}) {
  const [text, setText] = useState('')
  const running = s.live && (s.state === 'running' || s.state === 'waiting')
  const go = async (steer: boolean) => {
    const t = text.trim()
    if (!t || busy) return
    if (await onSend(t, steer)) setText('')
  }
  const ctx = { session: s }
  const extra = composerActions.filter((a) => a.show?.(ctx) ?? true).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
  return (
    <div className="ct-composer" data-testid="ct-composer">
      <textarea
        aria-label="Message to the session" rows={2} value={text} maxLength={4000}
        placeholder={running ? 'Queue a message, or ⌘Enter to steer now' : 'Message the session'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(e.metaKey || e.ctrlKey) } }}
      />
      <div className="ct-bar">
        <PermissionChip s={s} />
        {extra.map((a) => <Button key={a.id} size="sm" variant="ghost" onClick={() => void a.run(ctx)}>{a.label}</Button>)}
        {queued > 0 && <span className="ct-queue" data-testid="ct-queue">{queued} queued</span>}
        <span className="grow" />
        {running && <Button size="sm" disabled={!text.trim() || busy} onClick={() => void go(true)}>Steer</Button>}
        {running ? <Button size="sm" variant="primary" disabled={!text.trim() || busy} onClick={() => void go(false)}>Queue</Button>
          : <Button size="sm" variant="primary" icon="send" className="ct-send" aria-label="Send" disabled={!text.trim() || busy} onClick={() => void go(false)} />}
      </div>
    </div>
  )
}
