import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { ErrorBanner } from '../../pages/common'
import { Button, Checkbox, Dialog, Field } from '../../ui'
import { t, tn } from '../../../../shared/i18n'
import { IMPORT_PROMPT, importBody, startTicked, type MemoryImportPreview } from './importText'

/** Copy a prompt into another assistant, paste its answer, tick what to keep. The paste is only ever drawn as plain text. */
export function ImportMemories({ botId, onAdded }: { botId: string; onAdded(): void }) {
  const { agents, toast } = useApp()
  const [open, setOpen] = useState(false)
  // Kept while the dialog is closed: a press outside it must not lose the paste.
  const [text, setText] = useState('')
  // Where the part of a long paste under review starts. A line the owner passed on in an earlier part is not offered again.
  const [from, setFrom] = useState(0)
  const [shared, setShared] = useState(false)
  const [preview, setPreview] = useState<MemoryImportPreview | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)

  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(e) } finally { setBusy(false) } }
  const copy = () => run(async () => {
    try { await navigator.clipboard.writeText(IMPORT_PROMPT) } catch { throw new Error(t('Could not copy the prompt. Select it and copy it yourself.')) }
    setCopied(true); setTimeout(() => setCopied(false), 1500)
  })
  const load = async (at: number) => { const p = await api.previewMemoryImport(botId, text, shared, at); setTicked(startTicked(p)); setPreview(p) }
  const review = () => run(() => load(from))
  // A new list comes up in place, over a main button that was just pressed. Focus goes to the line above the list, where Enter presses nothing,
  // and Save waits a moment: a double click must not save lines nobody has seen.
  const top = useRef<HTMLParagraphElement>(null)
  const [seen, setSeen] = useState<MemoryImportPreview | null>(null)
  useEffect(() => { top.current?.focus(); const h = setTimeout(() => setSeen(preview), 500); return () => clearTimeout(h) }, [preview])
  const back = () => { setPreview(null); setErr(null) }
  const save = () => run(async () => {
    const { next } = preview!
    if (ticked.size) {
      const { imported } = await api.importMemories(importBody(preview!, ticked))
      onAdded()
      toast(tn(imported, 'Saved {n} memory', 'Saved {n} memories'))
    }
    setFrom(next ?? 0)
    if (next === undefined) { setText(''); setPreview(null); setOpen(false); return }
    try { await load(next) } catch (e) { setPreview(null); throw e } // these are done: Review tries the next part again
  })

  const free = preview ? preview.lines.flatMap((l, i) => (l.skip ? [] : [i])) : []
  const tick = (i: number, on: boolean) => { const s = new Set(ticked); if (on) s.add(i); else s.delete(i); setTicked(s) }
  const note = (l: MemoryImportPreview['lines'][number]) =>
    l.skip === 'saved' ? t('Already saved') : l.skip === 'secret' ? t('Looks like a secret, so it is not saved') : l.aside ? t('May not be a memory') : l.cut ? t('Shortened to fit') : undefined

  return (
    <div className="row gap" data-setting="memory.import">
      <Button type="button" size="sm" onClick={() => setOpen(true)}>{t('Import from another assistant…')}</Button>
      {open && (
        <Dialog title={t('Import from another assistant')} onClose={() => { back(); setOpen(false) }} footer={preview
          ? <><Button type="button" onClick={back}>{t('Back')}</Button><Button type="button" variant="primary" disabled={preview !== seen || (!ticked.size && preview.next === undefined)} loading={busy} onClick={() => void save()}>{ticked.size || preview.next === undefined ? tn(ticked.size, 'Save {n} memory', 'Save {n} memories') : t('Skip these')}</Button></>
          : <><Button type="button" onClick={() => setOpen(false)}>{t('Cancel')}</Button><Button type="button" variant="primary" disabled={!text.trim()} loading={busy} onClick={() => void review()}>{t('Review')}</Button></>}>
          <ErrorBanner error={err} onDismiss={() => setErr(null)} />
          {!preview && (
            <>
              <Field label={t('Copy this prompt into the other assistant')}>{(id) => (
                <>
                  <textarea id={id} className="textarea" readOnly rows={5} value={IMPORT_PROMPT} />
                  <div className="row gap"><Button type="button" size="sm" icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>{copied ? t('Copied') : t('Copy prompt')}</Button></div>
                </>
              )}</Field>
              <Field label={t('Paste its answer')}>{(id) => <textarea id={id} className="textarea" rows={7} value={text} onChange={(e) => { setText(e.target.value); setFrom(0) }} />}</Field>
              {from > 0 && <p className="hint">{t('Review carries on where you left off. Change the text to start over.')}</p>}
              <Checkbox checked={shared} onChange={setShared} label={t('Share with every Bot')} />
            </>
          )}
          {preview && preview.lines.length === 0 && <p ref={top} tabIndex={-1} className="hint" role="status">{t('No memories found in that text. Go back and paste the other assistant\'s answer.')}</p>}
          {preview && preview.lines.length > 0 && (
            <>
              <p ref={top} tabIndex={-1} className="hint" role="status">{!free.length ? t('Nothing new here to save.') : preview.row.scope === 'owner' ? t('Nothing is saved yet. Untick what you do not want every Bot to know.') : t('Nothing is saved yet. Untick what you do not want {name} to know.', { name: agents.find((a) => a.id === botId)?.name ?? '' })}</p>
              {free.length > 0 && <p className="hint">{t('If a Bot looks one of these up, it stops adding to shared memory in that chat until you start fresh.')}</p>}
              {free.length > 1 && <Checkbox checked={ticked.size === free.length} indeterminate={ticked.size > 0 && ticked.size < free.length} onChange={(on) => setTicked(new Set(on ? free : []))} label={t('Select all')} />}
              <ul className="plain" aria-label={t('Memories to import')}>
                {preview.lines.map((l, i) => (
                  <li key={i}><Checkbox checked={ticked.has(i)} disabled={!!l.skip} onChange={(on) => tick(i, on)} label={<span className="stack"><span>{l.text}</span>{note(l) && <span className="hint">{note(l)}</span>}</span>} /></li>
                ))}
              </ul>
              {preview.more > 0 && <p className="hint">{tn(preview.more, '{n} more did not fit. It comes up next.', '{n} more did not fit. They come up next.')}</p>}
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}
