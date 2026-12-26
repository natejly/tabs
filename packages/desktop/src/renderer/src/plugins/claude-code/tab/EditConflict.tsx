import { useEffect, useMemo, useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Skeleton } from '../../../ui'
import { lineDiff } from '../../../lib/editing'
import { normalizeLf } from '../../../lib/fileText'
import type { Preview } from './viewApi'
import { t } from '../../../../../shared/i18n'

/** A save was refused because the file changed underneath: both texts are kept, shown against each other, and the owner says which stands. */
export function EditConflict({ read, mine, at, onKeep, onTake }: { read: () => Promise<Preview>; mine: string; /** Changes with each refused save, so theirs is read again. */ at: unknown; onKeep: (theirs: Preview) => void; onTake: (theirs: Preview) => void }) {
  const [theirs, setTheirs] = useState<Preview>()
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { let live = true; setTheirs(undefined); setErr(null); read().then((p) => { if (live) setTheirs(p) }, (e) => { if (live) setErr(errText(e)) }); return () => { live = false } }, [at]) // eslint-disable-line react-hooks/exhaustive-deps -- read is a fresh closure each render
  const text = theirs && !theirs.binary && !theirs.truncated ? normalizeLf(theirs.text) : undefined
  const diff = useMemo(() => (text === undefined ? [] : lineDiff(text, mine)), [text, mine])
  return (
    <div className="fv-note fv-conflict" data-testid="files-conflict">
      <Banner kind="warn">{t('The file changed while you were editing. Nothing was saved, and both texts are kept.')}</Banner>
      {err && <Banner kind="error">{err}</Banner>}
      {!theirs && !err && <Skeleton lines={3} />}
      {text !== undefined && (
        <>
          <pre className="diff-pre editor-diff" tabIndex={0} aria-label={t('The file now, compared with your text')}>
            {diff.map((l, i) => <span key={i} className={`diff d-${l.op}`}>{l.op === 'add' ? '+ ' : l.op === 'del' ? '- ' : '  '}{l.text}{'\n'}</span>)}
          </pre>
          <span className="hint">{t('- is the file now, + is yours.')}</span>
        </>
      )}
      <div className="fv-conflict-actions">
        <Button size="sm" variant="primary" data-testid="files-keep-mine" disabled={!theirs?.version || text === undefined} onClick={() => onKeep(theirs!)}>{t('Keep mine')}</Button>
        <Button size="sm" variant="secondary" data-testid="files-take-theirs" disabled={!theirs} onClick={() => onTake(theirs!)}>{t('Take theirs')}</Button>
        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(mine).then(() => setCopied(true))}>{copied ? t('Copied') : t('Copy mine')}</Button>
      </div>
    </div>
  )
}
