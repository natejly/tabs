import { MATE_COLORS } from '@boathouse/protocol'
import { Crewmate } from './Crewmate'
import { MATE_SHAPE_IDS, MOOD_IDS } from './geometry'

const COLORS = Object.values(MATE_COLORS)

/** Dev-only. `#crew`: every mood, every shape, and the small sizes (screenshots). `#crew-perf`: 30 at 48px plus one at 160px, the perf harness scene. */
export function CrewGallery({ perf }: { perf?: boolean }) {
  if (perf) {
    return (
      <div id="crew-perf" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', background: 'var(--bg)' }}>
        {Array.from({ length: 30 }, (_, i) => <Crewmate key={i} shape={MATE_SHAPE_IDS[i % 8]} color={COLORS[i % 6]} size={48} seed={i + 1} mood="idle" />)}
        <Crewmate shape="squircle" color={COLORS[0]} size={160} seed={99} mood="idle" />
      </div>
    )
  }
  return (
    <div id="crew-gallery" style={{ padding: 20, display: 'grid', gap: 20, background: 'var(--bg)', color: 'var(--text)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
        {MOOD_IDS.map((m, i) => <figure key={m} style={{ margin: 0, textAlign: 'center' }}><Crewmate shape="squircle" color={COLORS[0]} size={110} seed={i + 1} mood={m} /><figcaption>{m}</figcaption></figure>)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
        {MATE_SHAPE_IDS.map((s, i) => <Crewmate key={s} shape={s} color={COLORS[i % 6]} size={96} seed={i + 3} />)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
        {[16, 20, 24, 32, 48].flatMap((sz) => MATE_SHAPE_IDS.map((s, i) => <Crewmate key={sz + s} shape={s} color={COLORS[i % 6]} size={sz} seed={i + sz} />))}
      </div>
    </div>
  )
}
