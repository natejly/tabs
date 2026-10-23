import type { AgentStatus } from '@boathouse/protocol'
import { BeanRower } from './BeanRower'
import { Pebble } from './Pebble'
import { COLORS } from '../lib/bean'

const MOODS: AgentStatus[] = ['working', 'thinking', 'waiting', 'idle']
const IDS = ['mail-room', 'scout', 'ledger', 'shipwright']

/** Dev-only (`#rowers`): every mood as a scene plus Pebble sizes and a sweep of ids, for the screenshot hook. */
export function RowerGallery() {
  return (
    <div className="rower-grid">
      {MOODS.map((s, i) => <BeanRower key={s} agent={{ id: IDS[i], name: s }} status={s} size={260} live />)}
      {MOODS.map((s, i) => (
        <div key={s} className="rower-row">
          {[28, 40, 56].map((px) => <Pebble key={px} agent={{ id: IDS[i], name: s }} status={s} size={px} />)}
        </div>
      ))}
      {Object.keys(COLORS).map((c) => <Pebble key={c} agent={{ id: c }} status="idle" size={56} />)}
    </div>
  )
}
