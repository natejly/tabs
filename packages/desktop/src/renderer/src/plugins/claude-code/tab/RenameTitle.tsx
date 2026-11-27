import { useState } from 'react'
import { errText } from '../../../api'
import { Button } from '../../../ui'
import { codeApi } from '../api'
import { cleanTitle } from './orchestration'

/** The tab header's title: double-click (or the edit button) turns it into a one-line input. Enter saves, Escape cancels; a refusal reverts the title and says why. */
export function RenameTitle({ id, title, onSaved }: { id: string; title: string; onSaved(title: string): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    const t = cleanTitle(draft ?? '')
    if (t === null || t === title) { setDraft(null); return } // empty or too long: nothing to save, the old title stays
    setDraft(null)
    try { onSaved((await codeApi.rename(id, t)).title); setErr(null) } catch (e) { setErr(errText(e)) }
  }
  if (draft !== null) {
    return <input className="ct-title-edit" aria-label="Session title" data-testid="ct-rename-input" autoFocus value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => { const host = e.currentTarget.parentElement; const back = () => requestAnimationFrame(() => host?.querySelector<HTMLElement>('.ct-rename')?.focus()) /* the input unmounts: focus goes back to the edit button, not the page */; if (e.key === 'Enter') { e.preventDefault(); void save(); back() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); back() } }} onBlur={() => void save()} />
  }
  return (
    <>
      <strong className="ct-title truncate" title={err ?? title} data-testid="ct-title" onDoubleClick={() => { setErr(null); setDraft(title) }}>{title}</strong>
      <Button variant="ghost" size="sm" icon="edit" className="ct-rename" data-testid="ct-rename" aria-label="Rename session" tip="Rename" onClick={() => { setErr(null); setDraft(title) }} />
      {err && <span className="ct-title-err" role="alert" data-testid="ct-rename-err">{err}</span>}
    </>
  )
}
