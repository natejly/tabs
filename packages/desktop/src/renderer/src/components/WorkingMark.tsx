import { useSyncExternalStore } from 'react'
import { rowingOn, subscribeRowing } from '../lib/rowing'

/** Inline "Working" mark. Default is a bobbing boat; Rowing animation swaps in oars and moving water. */
export function WorkingMark({ rowing }: { rowing?: boolean }) {
  const stored = useSyncExternalStore(subscribeRowing, rowingOn, () => false)
  const on = rowing ?? stored
  return (
    <div className={`working-mark${on ? ' rowing' : ''}`} role="status" aria-label="Working">
      {on ? <Rowing /> : <Ripple />}
    </div>
  )
}

function Ripple() {
  return (
    <svg viewBox="0 0 56 28" aria-hidden="true">
      <path className="wk-boat" d="M16 14h24l-3.5 6H19.5z" />
      <path className="wk-ripple" d="M4 23c5 2.2 9-2.2 14 0s9 2.2 14 0 9-2.2 14 0 9 2.2 10 0" />
    </svg>
  )
}

function Rowing() {
  return (
    <svg viewBox="0 0 64 32" aria-hidden="true">
      <path className="wk-water" d="M2 27h60" />
      <path className="wk-boat" d="M20 19h24l-4 6H24z" />
      <g className="wk-oar l"><line x1="6" y1="24" x2="30" y2="15" /></g>
      <g className="wk-oar r"><line x1="58" y1="24" x2="34" y2="15" /></g>
      <circle cx="32" cy="11" r="2.2" />
      <path className="wk-body" d="M32 13.4v5.2" />
    </svg>
  )
}
