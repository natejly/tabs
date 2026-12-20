import type { CodeControl, CodeSession } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { emit } from '../../../lib/bus'
import { Button, Dialog, Menu } from '../../../ui'
import { tabApi } from './api'
import { CODE_BYPASS_HINT, CODE_BYPASS_MODE } from '@boathouse/protocol'
import { useCodeConfig } from '../../coding/hooks'
import { ccMenu, ccModeLabel, ccModeOf, ccNote, isBypass, useCaps } from './claude'
import { t } from '../../../../../shared/i18n'

/** Claude Code's own controls beside the model chip. Each pick is one control call; the chip says briefly how it landed, and a refusal (a live terminal has no way to do it) goes to `onLine`. A mode other than Normal shows on the chip. */
export function CcChip({ s, onLine }: { s: CodeSession; /** The composer's status line: the refusal sentence. */ onLine?(text: string, error?: boolean): void }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('') // transient, like the model chip's "Applied"
  const [err, setErr] = useState('')
  const [dir, setDir] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const caps = useCaps(s, open)
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 2000); return () => clearTimeout(t) }, [note])
  const [pendingMode, setPendingMode] = useState<string | null>(null) // a mode pick shows at once; a slow (remote) session confirms it later, a refusal rolls it back
  /** null when it took, else the error sentence. */
  const run = async (c: CodeControl): Promise<string | null> => {
    setNote(''); setErr('')
    if (c.op === 'mode') setPendingMode(c.value)
    try {
      setNote(ccNote(await tabApi.control(s.id, c), c.op)); emit('code:update', { sessionId: s.id })
      if (c.op === 'mode') setTimeout(() => setPendingMode((p) => (p === c.value ? null : p)), 5000) // the record is the truth once it has had time to catch up
      return null
    } catch (e) {
      const t = errText(e)
      if (c.op === 'mode') setPendingMode(null)
      setNote('Failed')
      if (c.op !== 'addDir') { if (onLine) onLine(t, true); else setErr(t) }
      return t
    }
  }
  const real = ccModeOf(s)
  useEffect(() => { if (pendingMode !== null && real === pendingMode) setPendingMode(null) }, [real, pendingMode])
  const mode = pendingMode ?? real
  const shown: CodeSession = pendingMode === null ? s : { ...s, ccMode: pendingMode as CodeSession['ccMode'], bypassPermissions: pendingMode === CODE_BYPASS_MODE ? true : undefined } // the menu's checks follow the pick too
  const named = mode !== 'default' ? ccModeLabel(mode) : ''
  const { config } = useCodeConfig()
  const items = ccMenu({ s: shown, caps, run: (c) => void run(c), addDir: () => setDir(true), bypassOk: config?.allowBypass === true })
  const bypass = isBypass(shown)
  const label = note || named
  return (
    <span className="ct-ccbox">
      {bypass && <span className="ct-bypass" data-testid="ct-bypass" title={CODE_BYPASS_HINT}>{t('Bypass')}</span>}
      <Button ref={btn} variant="ghost" size="sm" icon="settings" className={`ct-cc cshell-txt${mode === 'plan' ? ' plan' : ''}${bypass ? ' bypass' : ''}`} data-testid="ct-cc" data-mode={mode} aria-haspopup="menu" aria-expanded={open} aria-label={`Claude Code controls${named ? `: ${named}` : ''}`} tip={label ? undefined : 'Claude Code controls'} onClick={() => setOpen((o) => !o)}>{label || undefined}</Button>
      {err && <span className="error-text ct-err truncate" role="alert">{err}</span>}
      <span className="sr-only" role="status">{note}</span>
      {open && <Menu anchor={btn} side="top" align="start" label={t('Claude Code controls')} items={items} onClose={() => setOpen(false)} />}
      {dir && <AddDirDialog onClose={() => setDir(false)} onAdd={(p) => run({ op: 'addDir', value: p })} />}
    </span>
  )
}

/** "Add a folder…": one path; the server checks it is a folder Claude Code may use. */
function AddDirDialog({ onClose, onAdd }: { onClose(): void; onAdd(path: string): Promise<string | null> }) {
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ok = path.trim().length > 1 && /^(\/|~\/|[A-Za-z]:[\\/])/.test(path.trim())
  const add = async () => {
    if (!ok || busy) return
    setBusy(true); setErr(null)
    const e = await onAdd(path.trim())
    if (e) { setErr(e); setBusy(false) } else onClose()
  }
  return (
    <Dialog title={t('Add a folder')} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!ok} loading={busy} onClick={() => void add()}>{t('Add')}</Button></>}>
      <div className="gx-body">
        <p className="gx-lead">{t('Claude Code may also read and edit files in this folder. Give its full path.')}</p>
        <input className="gx-field" aria-label={t('Folder path')} placeholder={t('/path/to/folder')} spellCheck={false} autoFocus value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }} />
        {err && <p className="gx-err" role="alert">{err}</p>}
      </div>
    </Dialog>
  )
}
