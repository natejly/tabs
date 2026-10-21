import type { AgentStatus } from '@grokbot/protocol'
import { BoathouseMark } from '../ui'
import { Pebble } from './Pebble'
import { Presence } from './Presence'

const MOODS: AgentStatus[] = ['idle', 'thinking', 'working', 'waiting']

/** Dev-only (`#marks`): rail mark, Pebble and Presence in every status, for the screenshot hook. */
export function MarkGallery() {
  return (
    <div className="mark-gallery">
      {MOODS.map((s) => <button key={s} className="rail-tile rail-mark" aria-label={s}><BoathouseMark status={s} />{s === 'waiting' && <span className="rail-dot" />}</button>)}
      {MOODS.map((s) => <BoathouseMark key={s} size={24} status={s} />)}
      {MOODS.map((s) => <Pebble key={s} agent={{ id: 'scout', name: s }} status={s} size={28} />)}
      {MOODS.map((s) => <Presence key={s} agent={{ id: 'scout', name: s, status: s }} />)}
    </div>
  )
}
