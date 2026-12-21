import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { Button, SegmentedControl, Spinner } from '../../ui'
import { PlainMarkdown } from '../claude-code/tab/PlainMarkdown'
import { pullsApi, type Artifact, type Artifacts } from './api'
import { t } from '../../../../shared/i18n'

// The page an artifact can paint, with no network, forms or base: T3's policy (pullRequestArtifact.ts), our own document.
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src 'none'; form-action 'none'; base-uri 'none'"
const doc = (html: string): string => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="color-scheme" content="light dark">${html}`

/** An HTML artifact: Source first; Preview runs it only after a press, in a frame with an opaque origin. */
function HtmlArtifact({ url, page, commit, a }: { url: string; page: number; commit?: string; a: Artifact }) {
  const [html, setHtml] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [mode, setMode] = useState<'source' | 'preview'>('source')
  useEffect(() => { setHtml(null); setErr(''); setMode('source'); void pullsApi.artifacts(url, page, commit, a.number).then((r) => (r.html === undefined ? setErr('Preview unavailable') : setHtml(r.html)), (e) => setErr(errText(e))) }, [url, page, commit, a.number, a.htmlUpdatedAt])
  if (html === null) return err ? <span className="pr-meta">{err}</span> : <Spinner />
  return (
    <div className="pr-edit">
      <div className="pr-bar">
        <SegmentedControl label={`${a.name} view`} value={mode} options={[{ value: 'source', label: t('Source') }, { value: 'preview', label: t('Preview') }]} onChange={setMode} />
        <span className="pr-meta">{t('HTML')}</span>
      </div>
      {mode === 'preview'
        ? <iframe title={a.name} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={doc(html)} style={{ width: '100%', height: '60vh', border: 0, background: 'var(--white)' }} />
        : <pre className="mono pr-meta" style={{ maxHeight: 320, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{html}</pre>}
    </div>
  )
}

/** Artifacts attached to the current revision of a GitHub pull request, five a page. */
export function PrArtifacts({ url, sha }: { url: string; sha: string }) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Artifacts | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => { setData(null); setErr(''); void pullsApi.artifacts(url, page, sha || undefined).then(setData, (e) => setErr(errText(e))) }, [url, page, sha])
  if (err) return <span className="pr-meta">{t('Could not load artifacts: {err}', { err })}</span>
  if (!data) return <Spinner />
  if (data.items.length === 0 && page === 1) return <span className="pr-meta">{t('No artifacts for this revision.')}</span>
  return (
    <div className="pr-tl">
      {data.items.map((a) => {
        const expandable = a.markdown !== null || a.htmlUpdatedAt !== undefined
        const on = expandable && open === a.number
        return (
          <section key={a.number} className="pr-edit">
            <div className="pr-bar">
              <strong>{a.name}</strong>
              {a.author && <span className="pr-meta">@{a.author}</span>}
              {a.commitSha && <code className="pr-meta">{a.commitSha.slice(0, 7)}</code>}
              {expandable ? <Button size="sm" variant="secondary" aria-expanded={on} onClick={() => setOpen(on ? null : a.number)}>{on ? t('Hide') : t('Show')}</Button> : <a className="pr-link" href={`${url}/artifacts/${a.number}`} target="_blank" rel="noreferrer">{t('Open on GitHub')}</a>}
            </div>
            {on && a.markdown !== null && <PlainMarkdown text={a.markdown} />}
            {on && a.htmlUpdatedAt !== undefined && <HtmlArtifact url={url} page={page} commit={sha || undefined} a={a} />}
          </section>
        )
      })}
      {(page > 1 || data.hasNextPage) && <div className="pr-bar"><Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>{t('Previous')}</Button><Button size="sm" variant="secondary" disabled={!data.hasNextPage} onClick={() => setPage(page + 1)}>{t('Next')}</Button></div>}
    </div>
  )
}
