import { Crewmate } from '../crewmate'
import { FACES } from './faces'

/** Step 1. Three faces, one promise, one button. */
export function Welcome({ onNext }: { onNext(): void }) {
  return (
    <div className="setup-col setup-welcome" style={{ width: 480 }}>
      <div className="setup-trio" aria-hidden="true">{FACES.slice(0, 3).map((f) => <Crewmate key={f.k} shape={f.shape} color={f.color} mood="idle" size={48} seed={f.seed} />)}</div>
      <div className="setup-title"><h1>Welcome to Tabs</h1><p className="lg">Everything is a tab. Chat with AI Bots that can use the web for you, in a browser that stays yours.</p></div>
      <div className="setup-cta">
        <button type="button" className="setup-primary lg" autoFocus onClick={onNext}>Continue</button>
        <span className="setup-note">About a minute. Every step can be skipped, and nothing here needs an account.</span>
      </div>
    </div>
  )
}
