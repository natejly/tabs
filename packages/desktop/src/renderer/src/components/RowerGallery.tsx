import type { AgentStatus } from '@grokbot/protocol'
import { BeanRower } from './BeanRower'

const MOODS: AgentStatus[] = ['working', 'thinking', 'waiting', 'idle']
const IDS = ['mail-room', 'scout', 'ledger', 'shipwright']

/** Dev-only (`#rowers`): every mood as a scene plus avatar sizes, for the screenshot hook. */
export function RowerGallery() {
  return (
    <div className="rower-grid">
      {MOODS.map((s, i) => <BeanRower key={s} agent={{ id: IDS[i], name: s }} status={s} size={260} mode="scene" live />)}
      {MOODS.map((s, i) => (
        <div key={s} className="rower-row">
          {[28, 40, 56].map((px) => <BeanRower key={px} agent={{ id: IDS[i], name: s }} status={s} size={px} />)}
        </div>
      ))}
    </div>
  )
}
