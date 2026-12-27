import { useState } from 'react'
import { errText } from '../../../api'
import { codeApi } from '../api'
import { renameTarget } from './orchestration'
import { t } from '../../../../../shared/i18n'
import { Tip } from '../../../ui'

/** The tab header's title: a click turns it into a one-line input. Enter or blur saves, Escape cancels, an empty or unchanged name reverts; a refusal reverts the title and says why. The new name shows at once, before the server's re-read. */
export function RenameTitle({ id, title, onSaved }: { id: string; title: string; onSaved(title: string): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [shown, setShown] = useState<{ from: string; to: string } | null>(null) // optimistic name, dropped once the prop moves on
  const name = shown && shown.from === title ? shown.to : title
  const save = async () => {
    const t = renameTarget(draft ?? '', name)
    setDraft(null)
    if (t === null) return
    setShown({ from: title, to: t })
    try { onSaved((await codeApi.rename(id, t)).title); setErr(null) } catch (e) { setShown(null); setErr(errText(e)) }
  }
  if (draft !== null) {
    return <input className="ct-title-edit" aria-label={t('Session name')} data-testid="ct-rename-input" autoFocus value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => { const host = e.currentTarget.parentElement; const back = () => requestAnimationFrame(() => host?.querySelector<HTMLElement>('.ct-title')?.focus()) /* the input unmounts: focus goes back to the name, not the page */; if (e.key === 'Enter') { e.preventDefault(); void save(); back() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); back() } }} onBlur={() => void save()} />
  }
  return (
    <>
      <Tip label={err ?? name} whenCut={!err}><button type="button" className="ct-title truncate" aria-label={`Rename session: ${name}`} data-testid="ct-title" onClick={() => { setErr(null); setDraft(name) }}>{name}</button></Tip>
      {err && <span className="ct-title-err" role="alert" data-testid="ct-rename-err">{err}</span>}
    </>
  )
}
