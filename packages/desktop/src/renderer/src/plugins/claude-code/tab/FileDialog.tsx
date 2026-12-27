import { lazy, Suspense, useCallback, useEffect, useRef } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { askConfirm, Button, Dialog, Skeleton } from '../../../ui'
import './view.css'
import { t } from '../../../../../shared/i18n'

const Pane = lazy(() => import('./Files').then((m) => ({ default: m.PreviewPane })))

/** A file a reply links to, over the chat: the side panel keeps what it shows. The same viewer and editor as the Files view, at the linked line. `front`: the session's tab is on screen. */
export function FileDialog({ session, path, line, front, onPanel, onClose }: { session: CodeSession; path: string; line?: number; front: boolean; onPanel(): void; onClose(): void }) {
  const dirty = useRef(false)
  const onDirty = useCallback((d: boolean) => { dirty.current = d }, [])
  const leave = (then: () => void) => {
    if (!dirty.current) return then()
    void askConfirm({ title: t('Discard your changes?'), body: t('This file has unsaved edits.'), confirmLabel: t('Discard'), danger: true }).then((ok) => { if (ok) then() })
  }
  const was = useRef(front)
  useEffect(() => { // another tab came to the front (Open as page): this must not lie over it
    if (was.current && !front && !dirty.current) onClose()
    was.current = front
  }, [front]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog title={path.split('/').pop()} className="fv-dialog" escapeKeepsFields onClose={() => leave(onClose)}
      actions={<Button size="sm" variant="ghost" icon="panel" data-skip-initial data-testid="file-dialog-panel" onClick={() => leave(onPanel)}>{t('Open in panel')}</Button>}>
      <div className="fv-dialog-pane" data-autofocus tabIndex={-1} data-testid="file-dialog">
        <Suspense fallback={<div className="fv-note"><Skeleton lines={4} /></div>}><Pane session={session} path={path} line={line} onDirty={onDirty} autoFocus /></Suspense>
      </div>
    </Dialog>
  )
}
