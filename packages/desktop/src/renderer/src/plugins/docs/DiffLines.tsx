import { useEffect, useState } from 'react'
import { Button, PopoverTrigger } from '../../ui'
import { api, errText } from '../../api'
import { capHunks, mark, type DocDiff } from '../../lib/docDiff'
import { t } from '../../../../shared/i18n'

/** Unified diff rows: +/- gutter marks (not hue alone), add/remove tint, mono text. */
export function DiffLines({ diff, max, onAll }: { diff: DocDiff; max?: number; onAll?(): void }) {
  const { shown, hidden } = capHunks(diff.hunks, max ?? Infinity)
  return (
    <div className="docdiff" role="group" aria-label={`Changes in version ${diff.version}`}>
      {diff.prevMissing && <p className="hint">{t('Earlier version no longer kept; showing everything as added.')}</p>}
      {shown.length === 0 || (shown.length === 1 && shown[0]!.t === ' ' && !shown[0]!.text) ? <p className="hint">{t('No text changes.')}</p> : shown.map((h, i) => (
        <div key={i} className={`docdiff-row ${h.t === '+' ? 'add' : h.t === '-' ? 'del' : h.t === '...' ? 'gap' : ''}`}>
          <span className="docdiff-mark" aria-label={h.t === '+' ? 'added' : h.t === '-' ? 'removed' : undefined}>{mark(h.t)}</span>
          <span className="docdiff-text">{h.text}</span>
        </div>
      ))}
      {(hidden > 0 || diff.truncated) && (onAll ? <button type="button" className="pres-more" onClick={onAll}>{t('Show all')}</button> : <p className="hint">{t('Showing the first {length} lines.', { length: shown.length })}</p>)}
    </div>
  )
}

/** Fetches one revision's diff when mounted (lazy: only rendered when expanded). */
export function LazyDiff({ kind, id, version, max, onAll }: { kind: 'file' | 'canvas'; id: string; version: number; max?: number; onAll?(): void }) {
  const [d, setD] = useState<DocDiff | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setD(null); setErr(null); api.docDiff(kind, id, version).then(setD).catch((e) => setErr(errText(e))) }, [kind, id, version])
  if (err) return <p className="error-text" role="alert">{err}</p>
  return d ? <DiffLines diff={d} max={max} onAll={onAll} /> : <p className="hint">{t('Loading changes…')}</p>
}

/** Chat-card "Changes" popover: this version's diff, fetched on first open, capped; Show all opens the viewer. */
export function ChangesMenu({ kind, id, version, onAll }: { kind: 'file' | 'canvas'; id: string; version: number; onAll(): void }) {
  return (
    <PopoverTrigger label={t('Changes in this version')} align="start" className="changes-pop" content={() => <LazyDiff kind={kind} id={id} version={version} max={12} onAll={onAll} />}>
      {(p) => <Button {...p} variant="ghost" size="sm" aria-label={t('Changes in this version')}>{t('Changes')}</Button>}
    </PopoverTrigger>
  )
}
