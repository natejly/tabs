// Reusable Bot identity pieces: blade swatch, role badge, avatar, label, chip, picker. Drop these in anywhere a Bot is named.
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BLADE_COLORS, type Agent, type AvatarSpec, type BladePattern as Pattern } from '@boathouse/protocol'
import { rankAgents } from '../lib/groupEntries'
import { bladeFor, COLORS, patternInk } from '../lib/bean'
import { Avatar } from '../ui'
import { BladePattern } from './BladePattern'
import { BotCrewmate } from './crewmate/BotCrewmate'

export { RoleBadge, BADGE_ICON } from './RoleBadge'
/** Alias of Avatar for call sites that want to say "Bot". */
export const BotAvatar = Avatar

type Who = { id?: string; name?: string; color?: string; blade?: string; role?: string; avatar?: AvatarSpec }

/** ~20px oar blade painted with a color and pattern. Pass `agent` or an explicit `color`/`pattern`. */
export function BladeSwatch({ agent, color, pattern, width = 22, label }: { agent?: Who; color?: string; pattern?: Pattern; width?: number; label?: string }) {
  const b = agent ? bladeFor(agent) : bladeFor({ color: color ?? BLADE_COLORS.teal, blade: pattern })
  const fill = COLORS[b.base], k = `bs${useId()}`
  return (
    <svg className="blade-swatch" width={width} height={width * .42} viewBox="0 0 26 11" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <clipPath id={k}><path d="M1,5.5 C1,2.5 5,1 9,1 H18 C23,1 25,3 25,5.5 C25,8 23,10 18,10 H9 C5,10 1,8.5 1,5.5 Z" /></clipPath>
      <g clipPath={`url(#${k})`}><rect width="26" height="11" fill={fill} /><BladePattern pattern={b.pattern} ink={patternInk(fill)} w={26} h={11} /></g>
      <path d="M1,5.5 C1,2.5 5,1 9,1 H18 C23,1 25,3 25,5.5 C25,8 23,10 18,10 H9 C5,10 1,8.5 1,5.5 Z" fill="none" stroke={`color-mix(in srgb, ${fill} 75%, #000)`} strokeWidth=".8" />
    </svg>
  )
}

/** Name with an optional muted role line. `meta` joins the role line (e.g. status). `heading` renders the name as an h1. */
export function BotLabel({ agent, variant = 'stacked', swatch, meta, heading }: { agent: Who & { kind?: string }; variant?: 'inline' | 'stacked'; swatch?: boolean; meta?: ReactNode; heading?: boolean }) {
  const name = heading ? <h1 className="truncate blabel-name">{agent.name}</h1> : <span className="truncate blabel-name">{agent.name}</span>
  const role = agent.role && <span className="blabel-role truncate">{agent.role}</span>
  const sw = swatch && <BladeSwatch agent={agent} />
  if (variant === 'inline') return <span className="blabel inline">{sw}{name}{role}{meta}</span>
  return (
    <span className="blabel stacked">
      <span className="blabel-top">{sw}{name}</span>
      {(role || meta) && <span className="blabel-sub">{role}{role && meta && <span aria-hidden="true"> · </span>}{meta}</span>}
    </span>
  )
}

/** Inline chip for an @mention or "from <Bot>": tiny Crewmate plus name. */
export function BotChip({ agent, at, from, onClick }: { agent: Who; at?: boolean; from?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <BotCrewmate agent={agent} mood="idle" size={16} />
      <span className="truncate">{from && <span className="bchip-pre">from </span>}{at && '@'}{agent.name}</span>
    </>
  )
  return onClick ? <button type="button" className="bchip" onClick={onClick}>{body}</button> : <span className="bchip">{body}</span>
}

/**
 * Listbox of Bots (avatar, name, role) for an @mention popup. Arrow keys move, Enter picks, Escape closes.
 * `query` filters with the same ranking as ⌘K (name first, then role words). Pass `index`/`onIndexChange` to drive it from a text field.
 */
export function BotPicker({ agents, query = '', onPick, onClose, index, onIndexChange, autoFocus }: {
  agents: Agent[]
  query?: string
  onPick(a: Agent): void
  onClose?(): void
  index?: number
  onIndexChange?(i: number): void
  autoFocus?: boolean
}) {
  const [own, setOwn] = useState(0)
  const id = useId()
  const list = rankAgents(query, agents)
  const idx = Math.min(index ?? own, Math.max(0, list.length - 1))
  const go = (i: number) => list.length && (onIndexChange ?? setOwn)((i + list.length) % list.length)
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); go(idx + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(idx - 1) }
    else if (e.key === 'Enter' && list[idx]) { e.preventDefault(); onPick(list[idx]) }
    else if (e.key === 'Escape' && onClose) { e.preventDefault(); onClose() }
  }
  return (
    <ul className="bot-picker" role="listbox" tabIndex={0} aria-label="Bots" aria-activedescendant={list[idx] ? `${id}-${idx}` : undefined} onKeyDown={key} ref={(el) => { if (autoFocus) el?.focus() }}>
      {list.map((a, i) => (
        <li key={a.id} id={`${id}-${i}`} role="option" aria-selected={i === idx} className={i === idx ? 'sel' : ''}
          onMouseMove={() => go(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(a)}>
          <Avatar agent={a} size="sm" />
          <BotLabel agent={a} />
        </li>
      ))}
      {list.length === 0 && <li className="bot-picker-none" role="presentation">No matches</li>}
    </ul>
  )
}
