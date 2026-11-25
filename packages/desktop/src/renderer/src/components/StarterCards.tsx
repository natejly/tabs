import { STARTER_CARDS, STARTER_HEADING, STARTER_SUB } from '../lib/starterCards'
import './starters.css'

/** "What can I do for you?" and six cards. A card only fills the composer through `onPick`; nothing is sent. Used by first-run step 4 only. */
export function StarterCards({ onPick, picked }: { onPick(text: string): void; picked?: string }) {
  return (
    <section className="starter" data-testid="starter-cards" aria-label="Starter ideas">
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
