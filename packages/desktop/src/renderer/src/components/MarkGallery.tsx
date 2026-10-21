import type { AgentStatus } from '@grokbot/protocol'
import type { CSSProperties } from 'react'
import { BoathouseMark, MarkOnWater } from '../ui'
import { Pebble } from './Pebble'
import { Presence } from './Presence'

const MOODS: AgentStatus[] = ['idle', 'thinking', 'working', 'waiting']

/** One row of frames: every copy is paused at a different point of the same animation (negative delay), so a single capture shows the motion. */
function Strip({ label, ms, step, children }: { label: string; ms: number; step: number; children: () => JSX.Element }) {
  const frames = Array.from({ length: Math.floor(ms / step) + 1 }, (_, i) => i * step)
  return (
    <div className="mark-strip">
      <b>{label}</b>
      {frames.map((t) => <span key={t} className="mark-frame" style={{ '--f': `-${t}ms` } as CSSProperties} title={`${t}ms`}>{children()}</span>)}
    </div>
  )
}

/** Dev-only (`#marks`): rail mark, Pebble and Presence in every status, plus frame strips of the signature animations, for the screenshot hook. */
export function MarkGallery() {
  return (
    <div className="mark-page">
    <div className="mark-gallery">
      {MOODS.map((s) => <button key={s} className="rail-tile rail-mark" aria-label={s}><BoathouseMark status={s} />{s === 'waiting' && <span className="rail-dot" />}</button>)}
      {MOODS.map((s) => <BoathouseMark key={s} size={24} status={s} />)}
      {MOODS.map((s) => <Pebble key={s} agent={{ id: 'scout', name: s }} status={s} size={28} />)}
      {MOODS.map((s) => <Presence key={s} agent={{ id: 'scout', name: s, status: s }} />)}
    </div>
      <div className="mark-strips">
        <Strip label="splash 72" ms={2400} step={200}>{() => <BoathouseMark size={72} motion="launch" />}</Strip>
        <Strip label="splash 32" ms={2400} step={300}>{() => <BoathouseMark size={32} motion="launch" />}</Strip>
        <Strip label="splash 16" ms={2400} step={300}>{() => <BoathouseMark size={16} motion="launch" />}</Strip>
        <Strip label="hover dip 30" ms={800} step={100}>{() => <button className="rail-tile rail-mark"><BoathouseMark motion="dip" /></button>}</Strip>
        <Strip label="on water" ms={4000} step={500}>{() => <MarkOnWater size={48} />}</Strip>
      </div>
    </div>
  )
}
