import type { CodeSession } from '@boathouse/protocol'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { notifyError } from '../../../context'
import { emit } from '../../../lib/bus'
import { Button, Dialog } from '../../../ui'
import { codeApi } from '../api'
import { activeKind, endConfirm } from './active'
import { t } from '../../../../../shared/i18n'

/**
 * Ending a session = stopping its process, same as the tab's End/Force stop. History stays. A session in the middle of a turn asks first:
 * the dialog's End button holds focus, so Enter confirms and Esc cancels. Returns `end(sessions)` and the `dialog` to render.
 */
export function useEndSessions(onDone?: (ids: string[]) => void): { end: (ss: CodeSession[]) => Promise<void>; dialog: ReactNode } {
  const [ask, setAsk] = useState<{ ss: CodeSession[]; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const done = useRef(onDone)
  done.current = onDone
  const run = useCallback(async (ss: CodeSession[]) => {
    setBusy(true)
    const ended: string[] = []
    try {
      for (const s of ss) { try { await codeApi.stop(s.id); ended.push(s.id); emit('code:update', { sessionId: s.id }) } catch (e) { notifyError(e) } }
    } finally { setBusy(false); setAsk(null); done.current?.(ended) }
  }, [])
  const end = useCallback(async (ss: CodeSession[]) => {
    if (!ss.length) return
    const text = endConfirm(ss.map((s) => s.title), ss.filter((s) => activeKind(s) === 'working').length)
    if (text) setAsk({ ss, text }); else await run(ss)
  }, [run])
  const dialog = ask && (
    <Dialog role="alertdialog" size="sm" title={ask.text} onClose={() => setAsk(null)} footer={<><Button variant="ghost" data-testid="end-cancel" onClick={() => setAsk(null)}>{t('Cancel')}</Button><Button variant="danger" data-autofocus loading={busy} data-testid="end-confirm" onClick={() => void run(ask.ss)}>{t('End')}</Button></>}>
      <p>{t('Its process stops cleanly. The session and its history stay, and you can pick it up again later.')}</p>
    </Dialog>
  )
  return { end, dialog }
}
