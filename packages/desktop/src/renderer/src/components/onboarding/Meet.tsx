import { useEffect, useState, type MutableRefObject } from 'react'
import { prefersReducedMotion } from '../../lib/avatarAnim'
import { Crewmate } from '../crewmate'
import { BIRTH_COPY, birthMood, birthNext, birthSkip, birthStart, birthWait } from './birth'
import { FIELD_MAX, type About } from './profile'

const SPARKS = [[-92, 40, 0], [96, 20, 0.3], [-60, -70, 0.6], [74, -66, 0.15], [-110, -10, 0.45], [112, 70, 0.75]] as const

/** Welcome: Pebble is born (dot, body with eyes closed, eyes open, greeting), then asks for a name. `seen` keeps Back and Next from replaying it. */
export function Meet({ about, set, seen }: { about: About; set(a: About): void; seen: MutableRefObject<boolean> }) {
  const [stage, setStage] = useState(() => birthStart(prefersReducedMotion(), seen.current))
  useEffect(() => {
    const wait = birthWait(stage)
    if (wait === null) { seen.current = true; return }
    const t = setTimeout(() => setStage(birthNext(stage)), wait)
    return () => clearTimeout(t)
  }, [stage, seen])
  useEffect(() => {
    if (stage === 'hello') return
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setStage(birthSkip(stage)) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [stage])
  const hello = stage === 'hello'
  const copy = hello ? null : BIRTH_COPY[stage]
  return (
    <div className="ob-meet" onClick={() => { if (!hello) setStage(birthSkip(stage)) }}>
      <div className="ob-art">
        <div className={`ob-halo ${stage}`} aria-hidden="true" />
        {stage === 'dot' ? <div className="ob-dot ob-anim" aria-hidden="true" />
          : <div className={stage === 'form' ? 'ob-form ob-anim' : undefined}><Crewmate shape="squircle" color="lavender" mood={birthMood(stage)} size={240} seed={2} track={stage !== 'form'} label={`Pebble, ${birthMood(stage)}`} /></div>}
        {hello && SPARKS.map(([x, y, d], i) => <span key={i} className="ob-spark ob-anim" aria-hidden="true" style={{ left: 180 + x, top: 150 + y, animationDelay: `${d}s`, background: i % 2 ? 'var(--warn, #F4C64E)' : 'var(--bot)' }} />)}
      </div>
      <div className="ob-copy">
        {copy ? (
          <div className="ob-rise ob-anim" key={stage}><h2>{copy[0]}</h2><p>{copy[1]}</p></div>
        ) : (
          <div className="ob-rise ob-anim">
            <h2 className="big">Hi, I'm Pebble.</h2>
            <p className="lead">I'll help you get set up.</p>
            <label htmlFor="meet-name" className="ob-label">What should I call you?</label>
            <input id="meet-name" className="ob-name" autoFocus autoComplete="off" placeholder="Your name" maxLength={FIELD_MAX} value={about.name} onChange={(e) => set({ ...about, name: e.target.value })} />
            <div className="ob-opt">
              <input aria-label="Where are you based? (optional)" placeholder="Based in (optional)" maxLength={FIELD_MAX} value={about.basedIn} onChange={(e) => set({ ...about, basedIn: e.target.value })} />
              <input aria-label="What do you do? (optional)" placeholder="What you do (optional)" maxLength={FIELD_MAX} value={about.does} onChange={(e) => set({ ...about, does: e.target.value })} />
            </div>
            <p className="hint">Saved to shared memory, which every Bot reads. Change it there anytime.</p>
          </div>
        )}
      </div>
    </div>
  )
}
