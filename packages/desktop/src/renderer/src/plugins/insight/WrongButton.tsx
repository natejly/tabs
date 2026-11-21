import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { ActionButton, Actions, Row } from '../../widgets/kit'
import { insightApi } from './api'

/**
 * "This was wrong" for the turn above a card (found by the card's time). A second click undoes it. Marking opens an optional one-line note:
 * Enter saves it, Esc skips. Shown only where the server says the turn was the owner's (it answers 404 for routine and Bot-to-Bot turns).
 */
export function WrongButton({ at }: { at: number }) {
  const { selectedId } = useApp()
  const [mark, setMark] = useState<{ id: string; note: string } | null | undefined>(undefined) // undefined: not known (or not markable)
  const [noting, setNoting] = useState(false)
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!selectedId) return
    let dead = false
    insightApi.markFor(selectedId, at).then((s) => { if (!dead) setMark(s.mark ?? null) }).catch(() => {})
    return () => { dead = true }
  }, [selectedId, at])
  if (!selectedId || mark === undefined) return null
  const toggle = () => {
    setErr(null)
    insightApi.toggleMark(selectedId, at).then((r) => { setMark(r.marked ? r.mark! : null); setNoting(r.marked); setNote('') }).catch((e) => setErr(errText(e)))
  }
  const save = () => { setNoting(false); if (mark && note.trim()) insightApi.setNote(mark.id, note.trim()).catch((e) => setErr(errText(e))) }
  return (
    <>
      <Actions><ActionButton label={mark ? 'Marked wrong. Undo' : 'This was wrong'} onClick={toggle} /></Actions>
      {noting && (
        <Row>
          <input
            className="input grow" autoFocus maxLength={300} placeholder="What was wrong? (optional, Enter to save)" aria-label="What was wrong"
            value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() } else if (e.key === 'Escape') { e.stopPropagation(); setNoting(false) } }}
          />
        </Row>
      )}
      {err && <Row><span className="error-text" role="alert">{err}</span></Row>}
    </>
  )
}
