import { useApp } from '../../context'
import { Tip } from '../../ui'
import { Icon } from '../icons'
import { useCode } from './hooks'

/** Rail pill: "2 coding". Hidden when nothing runs, waits or is queued. Click opens the Claude Code panel. */
export function CodePill() {
  const { summary: s } = useCode()
  const { openBeside } = useApp()
  if (!s || s.active + s.queued + s.waiting === 0) return null
  const n = s.active + s.queued
  const label = `${n} coding${s.waiting ? `, ${s.waiting} waiting for approval` : ''}`
  return (
    <Tip label={label} side="right">
      <button className="code-pill" aria-label={label} onClick={() => openBeside({ type: 'code', id: 'home', title: 'Claude Code' })}>
        <span className="mt-top">
          <Icon name="code" size={14} />
          <span className={`code-dot${s.waiting ? ' waiting' : ''}${s.active ? ' pulse' : ''}`} aria-hidden="true" />
        </span>
        <span className="mt-who">{n} coding</span>
      </button>
    </Tip>
  )
}
