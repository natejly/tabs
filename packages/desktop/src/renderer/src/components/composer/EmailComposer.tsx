import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { errText } from '../../api'
import { colorVar } from '../../plugins/google/accountsLib'
import { formatSize, matchAccount, recipientError, sameState, type ComposerState } from '../../lib/composer'
import { CONFIRM_MS, confirmStep, type Armed } from '../../widgets/kit'
import { useGoogleAccounts } from '../../plugins/google/accounts'
import { BodyEditor } from './BodyEditor'
import { contactPool, rememberContacts } from './contacts'
import { RecipientField } from './RecipientField'
import { t } from '../../../../shared/i18n'

export const AUTOSAVE_MS = 1500

export interface SendCtx {
  /** The state the composer started from (From already resolved to an email). */
  initial: ComposerState
  dirty: boolean
  /** Saves pending edits (autosave variant); true when nothing is pending or the save worked. */
  flush(): Promise<boolean>
}

/** A button that needs two presses (the first arms it, label gets a "?"). */
function ConfirmButton({ label, className, onConfirm, disabled, btnRef }: { label: string; className: string; onConfirm(): void; disabled?: boolean; btnRef?: React.Ref<HTMLButtonElement> }) {
  const [armed, setArmed] = useState<Armed>({})
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const press = () => {
    const step = confirmStep(armed, Date.now())
    setArmed(step.state)
    clearTimeout(timer.current)
    if (step.fire) return onConfirm()
    timer.current = setTimeout(() => setArmed({}), CONFIRM_MS)
  }
  return <button type="button" ref={btnRef} className={`${className}${armed.armedAt !== undefined ? ' armed' : ''}`} disabled={disabled} onClick={press}>{armed.armedAt !== undefined ? `${label}?` : label}</button>
}

export interface EmailComposerProps {
  initial: ComposerState
  quoted?: string
  attachments?: { name: string; size: number }[]
  /** Omit inside an approval card: the card's own Approve/Deny buttons act, the composer only reports edits through `onChange`. */
  primary?: { label: string; confirm?: boolean; busy?: boolean; onClick(s: ComposerState, ctx: SendCtx): void | Promise<unknown> }
  /** Debounced save in the background (draft widget); also enables the Save draft button and the status text. */
  autosave?(s: ComposerState): Promise<boolean>
  onDiscard?(): void
  onChange?(s: ComposerState): void
  error?: string | null
  autoFocusTo?: boolean
}

/** The shared email composer: From, To/Cc/Bcc chips, subject, formatted body, quoted thread, attachments note, actions. */
export function EmailComposer(p: EmailComposerProps) {
  const { accounts, error } = useGoogleAccounts()
  const ready = accounts !== null || !!error
  const initial = useMemo(() => {
    const m = accounts ? matchAccount(accounts, p.initial.account) : undefined
    return m ? { ...p.initial, account: m.email } : p.initial
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
  if (!ready) return <div className="cmp" aria-busy="true"><div className="cmp-row"><span className="cmp-label">{t('Loading')}</span></div></div>
  return <Inner {...p} initial={initial} />
}

function Inner({ initial, quoted, attachments, primary, autosave, onDiscard, onChange, error, autoFocusTo }: EmailComposerProps) {
  const { accounts } = useGoogleAccounts()
  const [s, setS] = useState(initial)
  const [showCc, setShowCc] = useState(initial.cc.length > 0)
  const [showBcc, setShowBcc] = useState(initial.bcc.length > 0)
  const [showQuoted, setShowQuoted] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [save, setSave] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [saveErr, setSaveErr] = useState('')
  const saved = useRef(initial)
  const latest = useRef(s)
  latest.current = s
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const sending = useRef<HTMLButtonElement>(null)
  const id = useId()

  const set = (patch: Partial<ComposerState>) => setS((x) => { const n = { ...x, ...patch }; onChange?.(n); return n })
  const dirty = !sameState(s, saved.current)

  // Saves run one at a time (a Send flush or Save click waits for the save in flight, then saves the newest text), so an older save can never finish after a newer one.
  const chain = useRef<Promise<boolean>>(Promise.resolve(true))
  const doSave = async (): Promise<boolean> => {
    if (!autosave) return true
    const cur = latest.current
    if (sameState(cur, saved.current)) return true
    setSave('saving')
    const ok = await autosave(cur).catch((e) => { setSaveErr(errText(e)); return false })
    if (ok) { saved.current = cur; setSave(sameState(latest.current, cur) ? 'saved' : 'idle'); setSaveErr('') } else setSave('failed')
    return ok
  }
  const runSave = (): Promise<boolean> => {
    clearTimeout(timer.current)
    return (chain.current = chain.current.then(doSave, doSave))
  }
  useEffect(() => {
    if (!autosave || sameState(s, saved.current)) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void runSave(), AUTOSAVE_MS)
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s])
  useEffect(() => { rememberContacts([{ to: [...s.to, ...s.cc, ...s.bcc] }]) }, [s.to, s.cc, s.bcc])

  const pool = contactPool()
  const problem = recipientError(s)
  const canSend = !problem && !primary?.busy
  const valid = (accounts ?? []).filter((a) => !a.invalid)
  const current = accounts ? matchAccount(accounts, s.account) : undefined
  const options = current && current.invalid ? [...valid, current] : valid
  const dot = colorVar(current?.color)

  const onKeyDown = (e: KeyboardEvent) => {
    if (!primary) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (canSend) sending.current?.click() }
    else if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); setCollapsed(true) }
  }
  const ctx = (): SendCtx => ({ initial, dirty, flush: runSave })
  const going = useRef(false)
  const go = () => {
    if (!primary || going.current) return // a double click must not send twice
    going.current = true
    void Promise.resolve(primary.onClick(latest.current, ctx())).catch(() => {}).finally(() => { going.current = false })
  }

  if (collapsed) {
    return (
      <div className="cmp collapsed">
        <button type="button" className="cmp-summary" aria-expanded="false" onClick={() => setCollapsed(false)}>
          <span className="cmp-label">{t('To')}</span>
          <span className="truncate">{s.to.join(', ') || t('No recipients')}</span>
          <span className="cmp-sep" aria-hidden="true">&middot;</span>
          <span className="truncate cmp-sum-subject">{s.subject || t('(no subject)')}</span>
          <span className="cmp-sum-edit">{t('Edit')}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="cmp" role="group" aria-label={t('Email composer')} onKeyDown={onKeyDown}>
      <div className="cmp-row">
        <label className="cmp-label" htmlFor={`${id}-from`}>{t('From')}</label>
        <span className="acc-dot" style={{ background: dot }} aria-hidden="true" />
        <select id={`${id}-from`} className="cmp-select" value={current?.email ?? s.account} onChange={(e) => set({ account: e.target.value })} disabled={!accounts}>
          {!current && <option value={s.account}>{s.account || t('Default account')}</option>}
          {options.map((a) => <option key={a.id} value={a.email}>{a.email}{a.label ? ` (${a.label})` : ''}{a.invalid ? t(' - needs sign-in') : ''}</option>)}
        </select>
      </div>
      <RecipientField
        label={t('To')} chips={s.to} onChange={(to) => set({ to })} pool={pool} autoFocus={autoFocusTo}
        trailing={(!showCc || !showBcc) && (
          <span className="cmp-toggles">
            {!showCc && <button type="button" className="cmp-toggle" onClick={() => setShowCc(true)}>{t('Cc')}</button>}
            {!showBcc && <button type="button" className="cmp-toggle" onClick={() => setShowBcc(true)}>{t('Bcc')}</button>}
          </span>
        )}
      />
      {(showCc || s.cc.length > 0) && <RecipientField label={t('Cc')} chips={s.cc} onChange={(cc) => set({ cc })} pool={pool} />}
      {(showBcc || s.bcc.length > 0) && <RecipientField label={t('Bcc')} chips={s.bcc} onChange={(bcc) => set({ bcc })} pool={pool} />}
      <div className="cmp-row">
        <label className="cmp-label" htmlFor={`${id}-subject`}>{t('Subject')}</label>
        <input id={`${id}-subject`} className="cmp-input" value={s.subject} maxLength={300} onChange={(e) => set({ subject: e.target.value })} />
      </div>
      <BodyEditor value={s.body} onChange={(body) => set({ body })} />
      {quoted ? (
        <div className="cmp-quote">
          <button type="button" className="cmp-toggle" aria-expanded={showQuoted} aria-controls={`${id}-q`} onClick={() => setShowQuoted((x) => !x)}>{showQuoted ? t('Hide quoted') : t('… show quoted')}</button>
          {showQuoted && <pre id={`${id}-q`} className="cmp-quoted">{quoted}</pre>}
        </div>
      ) : null}
      {attachments && attachments.length > 0 && (
        <div className="cmp-attach" role="group" aria-label={t('Original attachments (not included)')}>
          <span className="cmp-label">{t('Original attachments (not included)')}</span>
          {attachments.map((a, i) => <span key={`${a.name}${i}`} className="cmp-chip ro"><span className="cmp-chip-text">{a.name}</span><span className="cmp-size">{formatSize(a.size)}</span></span>)}
        </div>
      )}
      {(primary || autosave || onDiscard) && <div className="cmp-foot">
        {primary && (primary.confirm
          ? <ConfirmButton btnRef={sending} className="btn primary" label={primary.label} disabled={!canSend} onConfirm={go} />
          : <button type="button" ref={sending} className="btn primary" disabled={!canSend} onClick={go}>{primary.label}</button>)}
        {autosave && <button type="button" className="btn" disabled={!dirty || save === 'saving'} onClick={() => void runSave()}>{t('Save draft')}</button>}
        {onDiscard && <ConfirmButton className="btn ghost" label={t('Discard')} onConfirm={onDiscard} />}
        <span className="spacer" />
        {autosave && <span className="cmp-status" role="status">{save === 'saving' ? t('Saving...') : save === 'failed' ? `Not saved${saveErr ? `: ${saveErr}` : ''}` : save === 'saved' && !dirty ? t('Saved') : ''}</span>}
      </div>}
      {problem && <div className="cmp-hint" role="status">{problem}</div>}
      {error && <div className="error-text" role="alert">{error}</div>}
    </div>
  )
}
