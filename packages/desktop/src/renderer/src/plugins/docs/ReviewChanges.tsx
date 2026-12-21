import type { BotFile } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { reviewRange, type VersionLite } from '../../lib/fileReview'
import { diffLines, diffStats, pairUp, withContext, type DiffOp, type Row } from '../../lib/lineDiff'
import { askConfirm, Segmented, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

export type ReviewRange = NonNullable<ReturnType<typeof reviewRange>>

/** What a Bot changed in this file that the owner has not yet looked at (see reviewRange), and Keep / Revert for it. */
export function useFileReview(file: BotFile | null, onChanged: () => void) {
  const [state, setState] = useState<{ versions: VersionLite[]; reviewed: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const id = file?.id, version = file?.version
  const load = useCallback(async () => {
    if (!id) return setState(null)
    try { const [versions, r] = await Promise.all([api.fileVersions(id), api.fileReviewed(id)]); setState({ versions, reviewed: r.version }) } catch { setState(null) } // no history = nothing to review
  }, [id])
  useEffect(() => { setState(null); setErr(null) }, [id])
  useEffect(() => { void load() }, [load, version])
  const found = useMemo(() => (state ? reviewRange(state.versions, state.reviewed) : null), [state])
  const range = found && found.to === version ? found : null // the history of an older version is not this file's
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); await load(); onChanged() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return {
    range, busy, err,
    /** Accept: the file stays as the Bot left it, and is marked Reviewed. */
    keep: () => range && run(() => api.markFileReviewed(file!.id, range.to)),
    /** Restore the version from before the Bot's change (a new version of its own; the history keeps both). */
    async revert() {
      if (!range || !await askConfirm({ title: `Revert to v${range.from}?`, body: 'The file goes back to how it was before the Bot changed it. The Bot\'s version stays in the history.', confirmLabel: t('Revert'), danger: true })) return
      await run(() => api.restoreFile(file!.id, range.from))
    },
  }
}

const MAX_ROWS = 2000
const SIDE_MIN = 720

/** The Changes view: unified diff of the Bot's change, or side by side when the pane is wide. */
export function ReviewChanges({ file, range, botName, busy, err, onKeep, onRevert, onShowFile }: {
  file: BotFile; range: ReviewRange; botName?: string; busy: boolean; err: string | null
  onKeep(): void; onRevert(): void; onShowFile(): void
}) {
  const [before, setBefore] = useState<string | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [layout, setLayout] = useState<'unified' | 'side'>('unified')
  const [full, setFull] = useState(false)
  const [wide, setWide] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let dead = false
    setBefore(null); setLoadErr(null)
    api.fileVersion(file.id, range.from).then((v) => { if (!dead) setBefore(v.text) }).catch((e) => { if (!dead) setLoadErr(errText(e)) })
    return () => { dead = true }
  }, [file.id, range.from])
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setWide((e?.contentRect.width ?? 0) >= SIDE_MIN))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ops = useMemo(() => (before === null ? [] : diffLines(before, file.text)), [before, file.text])
  const stats = diffStats(ops)
  const rows = useMemo<Row[]>(() => (full ? ops : withContext(ops, 3)), [ops, full])
  const side = wide && layout === 'side'
  const shown = rows.slice(0, MAX_ROWS)
  const who = botName ?? 'The Bot'
  return (
    <div className="fr-changes" ref={root}>
      <div className="fr-bar row gap">
        <div className="grow">
          <strong>{t('{who} changed this file', { who })}</strong>
          <span className="hint tnum fr-sub">{t('v{from} to v{to}{v2}{v3}', { from: range.from, to: range.to, v2: range.changes > 1 ? ` (${range.changes} changes)` : '', v3: before !== null ? ` · +${stats.added} −${stats.removed}` : '' })}</span>
        </div>
        <Button type="button" disabled={busy} onClick={onKeep} tip="Keep the Bot's version and mark it Reviewed" variant="primary" size="sm">{t('Keep')}</Button>
        <Button type="button" disabled={busy} onClick={onRevert} tip={`Go back to v${range.from}`} size="sm">{t('Revert')}</Button>
        <span className="grow" />
        {wide && <Segmented label={t('Diff layout')} value={layout} options={[{ value: 'unified', label: t('Unified') }, { value: 'side', label: t('Side by side') }]} onChange={setLayout} />}
        <Button type="button" aria-pressed={full} tip={full ? 'Show only the changes' : 'Show every line of the file'} onClick={() => setFull((f) => !f)} variant="ghost" size="sm">{full ? t('Changes') : t('All lines')}</Button>
        <Button type="button" onClick={onShowFile} tip="Leave the diff and read the file" variant="ghost" size="sm">{t('File')}</Button>
      </div>
      {(err || loadErr) && <p className="error-text pad" role="alert">{err ?? loadErr}</p>}
      {before === null && !loadErr ? <p className="hint pad">{t('Loading changes…')}</p>
        : before !== null && stats.added + stats.removed === 0 ? <p className="hint pad">{t('No text changes. Keep marks it Reviewed.')}</p>
        : before !== null && (
          <div className={`fr-diff${side ? ' side' : ''}`} role="group" aria-label={`Changes from v${range.from} to v${range.to}`}>
            {side ? <Side rows={shown} /> : shown.map((r, i) => <Line key={i} r={r} />)}
            {rows.length > MAX_ROWS && <p className="hint pad">{t('Showing the first {MAX_ROWS} lines of the diff.', { MAX_ROWS })}</p>}
          </div>
        )}
    </div>
  )
}

const MARK: Record<string, string> = { '+': '+', '-': '−', ' ': '' }
const cls = (o: DiffOp) => (o.t === '+' ? 'add' : o.t === '-' ? 'del' : '')

function Line({ r }: { r: Row }) {
  if (r.t === 'skip') return <div className="fr-row skip">{t('⋯ {n} unchanged line{v1}', { n: r.n, v1: r.n === 1 ? '' : 's' })}</div>
  return (
    <div className={`fr-row ${cls(r)}`}>
      <span className="fr-n">{r.a ?? ''}</span><span className="fr-n">{r.b ?? ''}</span>
      <span className="fr-mark" aria-label={r.t === '+' ? 'added' : r.t === '-' ? 'removed' : undefined}>{MARK[r.t]}</span>
      <span className="fr-t">{r.text}</span>
    </div>
  )
}

function Side({ rows }: { rows: Row[] }) {
  return <>{pairUp(rows).map((p, i) => 'skip' in p
    ? <div key={i} className="fr-row skip span2">{t('⋯ {skip} unchanged line{v1}', { skip: p.skip, v1: p.skip === 1 ? '' : 's' })}</div>
    : (
      <div key={i} className="fr-pair">
        <div className={`fr-row ${p.l ? cls(p.l) : 'blank'}`}><span className="fr-n">{p.l?.a ?? ''}</span><span className="fr-mark" aria-label={p.l?.t === '-' ? 'removed' : undefined}>{p.l ? MARK[p.l.t] : ''}</span><span className="fr-t">{p.l?.text}</span></div>
        <div className={`fr-row ${p.r ? cls(p.r) : 'blank'}`}><span className="fr-n">{p.r?.b ?? ''}</span><span className="fr-mark" aria-label={p.r?.t === '+' ? 'added' : undefined}>{p.r ? MARK[p.r.t] : ''}</span><span className="fr-t">{p.r?.text}</span></div>
      </div>
    ))}</>
}

/** The merge view of an editing conflict: the Bot's current text against the owner's unsaved text. */
export function MergeDiff({ theirs, mine }: { theirs: string; mine: string }) {
  const rows = useMemo(() => withContext(diffLines(theirs, mine), 2).slice(0, MAX_ROWS), [theirs, mine])
  return (
    <div className="fr-diff fr-merge" role="group" aria-label={t('The Bot\'s version compared with yours')}>
      {rows.length === 1 && rows[0]!.t === 'skip' ? <p className="hint pad">{t('Your text matches the Bot\'s.')}</p> : rows.map((r, i) => <Line key={i} r={r} />)}
    </div>
  )
}
