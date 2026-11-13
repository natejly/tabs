import type { Mood } from '../crewmate/geometry'
import { Crewmate } from '../crewmate'

/** Pebble (the main Bot, lavender squircle) and one line: every step opens with this, so the character is always the one talking. */
export function ObHead({ mood, headline, line, bad = false, size = 96 }: { mood: Mood; headline: string; line?: string; bad?: boolean; size?: number }) {
  return (
    <div className="ob-head">
      <Crewmate shape="squircle" color="lavender" mood={mood} size={size} seed={2} track label={`Pebble, ${mood}`} />
      <div className="ob-say">
        <h2>{headline}</h2>
        {line && <p role="status" className={bad ? 'bad' : undefined}>{line}</p>}
      </div>
    </div>
  )
}
