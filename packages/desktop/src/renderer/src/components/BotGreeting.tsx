import type { ReactNode } from 'react'

/** The Bot speaks first in an empty thread. UI only: never stored in the transcript and never sent to the model; it vanishes with the first real entry. */
export function BotGreeting({ avatar, name, role, starters, onPick }: { avatar: ReactNode; name: string; role?: string; starters?: readonly string[]; onPick?: (s: string) => void }) {
  return (
    <div className="greet" data-testid="bot-greeting">
      <div className="greet-row">
        <span className="greet-ava" aria-hidden="true">{avatar}</span>
        <div className="greet-body">
          <div className="assistant">Hi, I'm {name}. What can I help you with?</div>
          {role && <div className="greet-role">{role}</div>}
          {!!starters?.length && (
            <ul className="greet-list" aria-label="Suggestions">
              {starters.map((s) => <li key={s}><button type="button" className="greet-opt" onClick={() => onPick?.(s)}><span className="greet-arrow" aria-hidden="true">→</span><span>{s}</span></button></li>)}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
