import type { Effort } from '@boathouse/protocol'
import { useRef, useState } from 'react'
import { useApp } from '../context'
import { useChatPrefs } from '../lib/chatPrefs'
import { Button } from '../ui/Button'
import { Menu, type MenuEntry } from '../ui/Menu'
import { Tip } from '../ui'
import { useChatModel, useEffortSupport } from './ComposerModel'

const LEVELS: { id: Effort; label: string; desc: string }[] = [
  { id: 'low', label: 'Low', desc: 'Quick answers, little thinking' },
  { id: 'medium', label: 'Medium', desc: 'Balanced' },
  { id: 'high', label: 'High', desc: 'Thinks longest, slowest and costliest' },
]

/** Rising bars on whole pixels (T3's effort glyph): one per level, filled up to the current one; colour follows the text. */
function Bars({ filled }: { filled: number }) {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
      {[0, 1, 2].map((i) => <rect key={i} x={i * 4} y={10 - (i + 1) * 3 - 1 + 1} width="2" height={(i + 1) * 3 + 1} rx="0.5" fill="currentColor" opacity={i < filled ? 1 : 0.28} />)}
    </svg>
  )
}

/** Effort chip next to the model chip: this chat's thinking effort (default = Settings > Models > Thinking effort). Only shown when the chat's model takes one. */
export function ComposerEffort({ agentId }: { agentId: string }) {
  const { settings } = useApp()
  const { prefs, set } = useChatPrefs(agentId)
  const model = useChatModel(agentId)
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  const supported = useEffortSupport(model)
  if (!supported) return null
  const def = prefs?.botEffort ?? settings.effort
  const cur = prefs?.effort ?? def
  const lvl = LEVELS.find((l) => l.id === cur) ?? LEVELS[1]!
  const items: MenuEntry[] = [
    ...LEVELS.map((l): MenuEntry => ({ label: l.label, desc: l.desc, checked: l.id === cur, shortcut: l.id === def ? 'Default' : undefined, onSelect: () => { set({ effort: l.id === def ? null : l.id }).catch((e) => setErr(e instanceof Error ? e.message : 'Could not change the effort')) } })),
    ...(prefs?.effort ? ['sep' as const, { label: 'Reset to Bot default', onSelect: () => { set({ effort: null }).catch(() => {}) } }] : []),
  ]
  return (
    <>
      <Tip label={err || `Thinking effort${prefs?.effort ? ' · this chat' : ''}`} side="top">
        <Button ref={btn} variant="ghost" size="sm" className={`mp-trigger effort-chip${open ? ' on' : ''}`} aria-label={`Effort: ${lvl.label}`} aria-haspopup="menu" aria-expanded={open} data-effort={cur} data-picked={!!prefs?.effort || undefined} onClick={() => { setErr(''); setOpen((o) => !o) }}>
          <Bars filled={LEVELS.indexOf(lvl) + 1} /><span className="mp-name">{lvl.label}</span>
        </Button>
      </Tip>
      {open && <Menu anchor={btn} side="top" align="start" label="Thinking effort" items={items} onClose={() => setOpen(false)} />}
    </>
  )
}
