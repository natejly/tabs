import type { AgentStatus } from '@boathouse/protocol'
import { BeanRower } from './BeanRower'
import { Pebble } from './Pebble'
import { COLORS } from '../lib/bean'
import { Ava } from '../plugins/avatar/Ava'
import { MOODS as AVA_MOODS } from '../plugins/avatar/mood'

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
      <div className="ava-gallery" style={{ display: 'flex', flexWrap: 'wrap', gap: 24, padding: 16 }}>
        {AVA_MOODS.map((m, i) => <Ava key={m} agent={{ id: IDS[i % 4], name: m }} mood={m} />)}
        <Ava agent={{ id: 'hat', name: 'hat', avatar: { glyph: 'none', hat: 'tophat', eyewear: 'round', accessory: 'bowtie', colors: { accent: 'gold' }, shape: 'bean' } }} mood="celebrating" />
        {/* a 1px inline photo: no face is drawn, but marks, shading and the status ring still apply */}
        <Ava agent={{ id: 'photo', name: 'photo', avatar: { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'ink' }, photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' } }} mood="approval" />
      </div>
      {Object.keys(COLORS).map((c) => <Pebble key={c} agent={{ id: c }} status="idle" size={56} />)}
    </div>
  )
}
