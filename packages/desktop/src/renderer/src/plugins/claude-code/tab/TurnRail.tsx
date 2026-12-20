import { useRef } from 'react'
import { Tooltip } from '../../../ui'
import { markAt, type TurnMark } from './turnMarks'
import { t } from '../../../../../shared/i18n'

/** The rail beside the chat (T3's timeline minimap): a mark per owner message, a hover card with the prompt and the start of the reply, click or drag to jump, Up/Down step. Shown from 2 turns. */
export function TurnRail({ marks, active, onJump }: { marks: TurnMark[]; active: number; onJump(i: number): void }) {
  const rail = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const at = (y: number): number => { const r = rail.current!.getBoundingClientRect(); return markAt(marks.length, (y - r.top) / Math.max(1, r.height)) }
  return <div ref={rail} className="ct-rail" role="listbox" aria-label={t('Turns')} aria-orientation="vertical" tabIndex={0} data-testid="ct-rail"
    onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (!d) return; e.preventDefault(); onJump(Math.max(0, Math.min(marks.length - 1, active + d))) }}
    onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); onJump(at(e.clientY)) }}
    onPointerMove={(e) => { if (drag.current) onJump(at(e.clientY)) }}
    onPointerUp={(e) => { drag.current = false; e.currentTarget.releasePointerCapture?.(e.pointerId) }}>
    {marks.map((m, i) => <Tooltip key={m.seq} card side="left" label={<span className="ct-rail-card"><b>{m.prompt}</b>{m.reply && <span>{m.reply}</span>}</span>}>
      <div role="option" aria-selected={i === active} aria-label={`Turn ${i + 1}: ${m.prompt}`} className={`ct-rail-mark${i === active ? ' on' : ''}`} data-testid="ct-rail-mark" />
    </Tooltip>)}
  </div>
}
