import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { useAppOptional } from '../../context'
import { askPrompt } from '../../lib/fileReview'
import { useAskTarget } from '../../components/viewer/SelectionBar'
import { Button, Tip } from '../../ui'
import { t } from '../../../../shared/i18n'

/**
 * "Ask <Bot> to change this" for a selected line range: a chip in the Bot's colour that opens a one-line prompt and sends it to that Bot's chat,
 * with the file id, version and line range riding along as the viewing ref (the files plugin turns them into a note for the Bot). The Bot's edit then arrives as a new version, which the Changes view shows as a diff.
 */
export function AskChange({ range, file, agentId, disabledWhy }: {
  range: { from: number; to: number } | null
  file: { id: string; name: string; version: number }
  agentId?: string
  /** Set while the lines on screen are not any saved version (unsaved edits): the Bot would read different lines. */
  disabledWhy?: string
}) {
  const target = useAskTarget(agentId)
  const app = useAppOptional()
  const [held, setHeld] = useState<{ from: number; to: number } | null>(null) // the range at the moment the prompt opened: clicking into the field clears the selection
  const [draft, setDraft] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | { err: string }>('idle')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (held) input.current?.focus() }, [held])
  useEffect(() => { setHeld(null); setState('idle'); setDraft('') }, [file.id])
  const r = held ?? range
  if (!target || !r) return null
  const send = async () => {
    const ask = draft.trim()
    if (!ask || !held) return
    setState('sending')
    try {
      await api.sendPrompt(target.bot.id, askPrompt({ name: file.name, version: file.version, from: held.from, to: held.to, ask }), undefined, undefined, { kind: 'file', id: file.id, version: file.version, lines: held })
      setState('sent'); setDraft('')
    } catch (e) { setState({ err: errText(e) }) }
  }
  const label = r.from === r.to ? `line ${r.from}` : `lines ${r.from}-${r.to}`
  const close = () => { setHeld(null); setState('idle') }
  return (
    <div className="fr-ask" role="group" aria-label={t('Ask for a change')} onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault() }}>
      {state === 'sent' ? (
        <>
          <span className="hint">{t('Sent to {name}. Its edit will show up here as a diff.', { name: target.bot.name })}</span>
          <Button type="button" onClick={() => app?.navigate(`chat:${target.bot.id}`)} variant="ghost" size="sm">{t('Open chat')}</Button>
          <Button type="button" onClick={close} variant="ghost" size="sm">{t('Done')}</Button>
        </>
      ) : held ? (
        <>
          <input ref={input} className="input sm grow" aria-label={`What should ${target.bot.name} change in ${label}?`} placeholder={`What should change in ${label}?`} value={draft} disabled={state === 'sending'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }} />
          <button type="button" className="sel-ask" style={{ background: target.color }} disabled={!draft.trim() || state === 'sending'} onClick={() => void send()}>{state === 'sending' ? t('Sending…') : `Send to ${target.bot.name}`}</button>
          <Button type="button" onClick={close} variant="ghost" size="sm">{t('Cancel')}</Button>
          {typeof state === 'object' && <span className="error-text" role="alert">{state.err}</span>}
        </>
      ) : (
        <Tip label={disabledWhy}><button type="button" className="sel-ask" style={{ background: target.color }} disabled={!!disabledWhy} onClick={() => setHeld(range)}>
          {t('Ask {name} to change this ({label})', { name: target.bot.name, label })}</button></Tip>
      )}
    </div>
  )
}
