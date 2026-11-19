import { useRef, useState, type RefObject } from 'react'
import { emit } from '../lib/bus'
import { LEVEL_ITEMS, MODE_LABEL, modeLabel, PLAN_DESC, SKIP_DESC, type ComposerMode as Mode } from '../lib/composerMode'
import { Button } from '../ui/Button'
import { Menu, type MenuEntry } from '../ui/Menu'
import { Icon } from './icons'

/** The one mode chip in the composer's meta row: the Bot's permission level (or Skip permissions) plus Plan first. Opens a menu; the level keys are in Composer. */
export function ComposerMode({ mode, plan, mac, onMode, onPlan }: { mode: Mode; plan: boolean; mac: boolean; onMode(m: Mode): void; onPlan(on: boolean): void }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const anchor = useRef<HTMLElement | null>(null) // whichever of the chip and the "…" button opened the menu (the other is display:none)
  const openFrom = (e: { currentTarget: HTMLElement }) => { anchor.current = e.currentTarget; setOpen((o) => !o) }
  const skip = mode === 'skip'
  const mod = mac ? '⌘⇧' : 'Ctrl+Shift+'
  const items: MenuEntry[] = [
    ...LEVEL_ITEMS.map((l): MenuEntry => ({ label: l.label, desc: l.desc, checked: mode === l.id, onSelect: () => onMode(l.id) })),
    { label: 'Plan first', desc: PLAN_DESC, shortcut: `${mod}P`, checked: plan, onSelect: () => onPlan(!plan) },
    'sep',
    { label: MODE_LABEL.skip, desc: SKIP_DESC, icon: 'warn', danger: true, checked: skip, onSelect: () => onMode('skip') },
    'sep',
    { label: 'Default for all Bots… (Settings › Safety)', onSelect: () => emit('navigate', 'settings:safety') },
  ]
  const label = modeLabel(mode, plan)
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" className={`mode-label mode-chip composer-chip${skip ? ' skip' : ''}${open ? ' on' : ''}`} aria-label={`Mode: ${label}`} aria-haspopup="menu" aria-expanded={open}
        title={`Permission mode (cycle Ask, Auto, Act: ${mod}M · Plan first: ${mod}P)`} onClick={openFrom}>
        <Icon name={skip ? 'warn' : 'lock'} size={14} /><span className="mode-text">{label}</span>
      </Button>
      {/* Narrow composer: the chip folds into this "…" button, which opens the same menu (T3's compact controls menu). */}
      <Button variant="ghost" size="sm" className={`mode-label mode-more composer-chip${open ? ' on' : ''}`} aria-label={`More: ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={openFrom}><Icon name="moreH" size={14} /></Button>
      {open && <Menu anchor={anchor as RefObject<HTMLElement>} side="top" align="start" label="Permission mode" items={items} onClose={() => setOpen(false)} />}
    </>
  )
}
