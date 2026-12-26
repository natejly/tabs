import { useRef, useState } from 'react'
import { emit } from '../lib/bus'
import { LEVEL_ITEMS, MODE_LABEL, modeLabel, PLAN_DESC, SKIP_DESC, type ComposerMode as Mode } from '../lib/composerMode'
import { Button } from '../ui/Button'
import { Menu, type MenuEntry } from '../ui/Menu'
import { t } from '../../../shared/i18n'

/** The mode menu: the three levels, Plan first and Skip permissions. The chip and the simple message box's + menu show the same rows. */
export function modeItems(mode: Mode, plan: boolean, mac: boolean, onMode: (m: Mode) => void, onPlan: (on: boolean) => void): MenuEntry[] {
  return [
    ...LEVEL_ITEMS.map((l): MenuEntry => ({ label: l.label, desc: l.desc, checked: mode === l.id, onSelect: () => onMode(l.id) })),
    { label: t('Plan first'), desc: PLAN_DESC, shortcut: `${mac ? '⌘⇧' : 'Ctrl+Shift+'}P`, checked: plan, onSelect: () => onPlan(!plan) },
    'sep',
    { label: MODE_LABEL.skip, desc: SKIP_DESC, icon: 'warn', danger: true, checked: mode === 'skip', onSelect: () => onMode('skip') },
    'sep',
    { label: t('Default for all Bots… (Settings › Safety)'), onSelect: () => emit('navigate', 'settings:safety') },
  ]
}

/** The one mode chip in the composer's meta row: the Bot's permission level (or Skip permissions) plus Plan first. Opens a menu; the level keys are in Composer. */
export function ComposerMode({ mode, plan, mac, onMode, onPlan }: { mode: Mode; plan: boolean; mac: boolean; onMode(m: Mode): void; onPlan(on: boolean): void }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const skip = mode === 'skip'
  const mod = mac ? '⌘⇧' : 'Ctrl+Shift+'
  const items = modeItems(mode, plan, mac, onMode, onPlan)
  const label = modeLabel(mode, plan)
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" className={`mode-label mode-chip cshell-txt cshell-perm${skip ? ' skip' : plan ? ' plan' : ''}${open ? ' on' : ''}`} aria-label={`Mode: ${label}`} aria-haspopup="menu" aria-expanded={open}
        title={`Permission mode (cycle Ask, Auto, Act: ${mod}M · Plan first: ${mod}P)`} onClick={() => setOpen((o) => !o)}>
        <span className="mode-text truncate">{label}</span>
      </Button>
      {open && <Menu anchor={btn} side="top" align="start" label={t('Permission mode')} items={items} onClose={() => setOpen(false)} />}
    </>
  )
}
