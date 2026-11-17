import type { ReactNode } from 'react'
import { STARTER_CARDS, STARTER_HEADING, STARTER_SUB } from '../lib/starterCards'
import './starters.css'

/** "What can I do for you?" and six cards. A card only fills the composer through `onPick`; nothing is sent. Shared by every empty chat and first-run step 4. */
export function StarterCards({ onPick, picked, face }: { onPick(text: string): void; picked?: string; /** The Bot's own character, above the heading. */ face?: ReactNode }) {
  return (
    <section className="starter" data-testid="starter-cards" aria-label="Starter ideas">
      {face && <div className="starter-face">{face}</div>}
      <div className="starter-head">
        <h2>{STARTER_HEADING}</h2>
        <p>{STARTER_SUB}</p>
      </div>
      <div className="starter-grid">
        {STARTER_CARDS.map((c) => (
          <button key={c.id} type="button" className="starter-card" aria-pressed={picked === c.text} onClick={() => onPick(c.text)}>
            <span className="starter-tag">{c.tag}</span>
            <span className="starter-text">{c.text}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
