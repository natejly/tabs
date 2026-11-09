import type { RefObject } from 'react'

/** Find (and replace) bar of a document editor. Enter / Shift+Enter step, Esc closes; the owner of the state does the searching. */
export function FindBar({ q, onQ, rep, onRep, showRep, onShowRep, count, idx, onStep, onClose, onReplace, onReplaceAll, input }: {
  q: string; onQ(v: string): void
  rep: string; onRep(v: string): void
  showRep: boolean; onShowRep(v: boolean): void
  count: number; idx: number
  onStep(d: 1 | -1): void; onClose(): void; onReplace(): void; onReplaceAll(): void
  input: RefObject<HTMLInputElement>
}) {
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'Enter') { e.preventDefault(); if (e.target === input.current) onStep(e.shiftKey ? -1 : 1); else onReplace() }
    else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyG') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1) }
  }
  return (
    <div className="find-bar" role="search" onKeyDown={key}>
      <div className="row gap">
        <button type="button" className="btn sm ghost" aria-expanded={showRep} aria-label="Show replace" onClick={() => onShowRep(!showRep)}>{showRep ? '▾' : '▸'}</button>
        <input ref={input} className="grow" value={q} placeholder="Find" aria-label="Find" onChange={(e) => onQ(e.target.value)} />
        <span className="hint tnum" aria-live="polite">{q ? (count ? `${idx + 1} / ${count}` : 'No matches') : ''}</span>
        <button type="button" className="btn sm ghost" disabled={!count} aria-label="Previous match" onClick={() => onStep(-1)}>Prev</button>
        <button type="button" className="btn sm ghost" disabled={!count} aria-label="Next match" onClick={() => onStep(1)}>Next</button>
        <button type="button" className="btn sm ghost" aria-label="Close find" onClick={onClose}>Close</button>
      </div>
      {showRep && (
        <div className="row gap">
          <input className="grow" value={rep} placeholder="Replace with" aria-label="Replace with" onChange={(e) => onRep(e.target.value)} />
          <button type="button" className="btn sm" disabled={!count} onClick={onReplace}>Replace</button>
          <button type="button" className="btn sm" disabled={!count} onClick={onReplaceAll}>Replace all</button>
        </div>
      )}
    </div>
  )
}
