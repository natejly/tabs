import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodeReviewRes } from '@boathouse/protocol'
import { errText } from '../../../api'
import { Banner, Button, EmptyState, Skeleton } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import './view.css'

/** The review guide of a session or a pull request: what changed, the order to read it in, and where to look closely. A stop opens that file in the diff, where lines take comments. */
export function ReviewGuide({ k, load, write, onOpen }: { /** Reads again when this changes. */ k: string; load: () => Promise<CodeReviewRes>; write: () => Promise<CodeReviewRes>; onOpen: (path: string) => void }) {
  const [res, setRes] = useState<CodeReviewRes>()
  const [err, setErr] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const fns = useRef({ load, write })
  fns.current = { load, write }
  const at = useRef(k)
  at.current = k
  const read = useCallback(() => { const mine = at.current; setErr(null); fns.current.load().then((r) => { if (at.current === mine) setRes(r) }, (e) => { if (at.current === mine) setErr(errText(e)) }) }, [])
  useEffect(() => { setRes(undefined); read() }, [k, read])
  const make = () => { const mine = at.current; setWriting(true); setErr(null); fns.current.write().then((r) => { if (at.current === mine) setRes(r) }, (e) => { if (at.current === mine) setErr(errText(e)) }).finally(() => setWriting(false)) }
  const guide = res?.narrative ?? res?.stale
  const files = res?.facts.files ?? []
  const stop = (path: string) => {
    const f = files.find((x) => x.path === path)
    return (
      <li key={path}>
        <Button size="sm" variant="ghost" className="rg-stop" onClick={() => onOpen(path)}>
          <span className="rg-path">{path}</span>
          {f && <span className="rg-count tnum">+{f.add} -{f.del}</span>}
          {f?.flags.map((x) => <span key={x} className="rg-flag">{x}</span>)}
        </Button>
      </li>
    )
  }
  const risky = files.filter((f) => f.flags.length && !guide?.order.includes(f.path))
  const button = <Button size="sm" variant={guide ? 'secondary' : 'primary'} loading={writing} disabled={!res || !files.length} onClick={make}>{guide ? t('Write again') : t('Write guide')}</Button>
  return (
    <div className="rg" data-testid="review-guide">
      {err && <Banner kind="error" onRetry={read}>{err}</Banner>}
      {!res ? (!err && <Skeleton lines={4} />) : !guide ? (
        <EmptyState title={t('No guide yet')} desc={res.facts.note ?? t('A model reads the changes and says where to look first. It uses your usage.')} action={button} />
      ) : (
        <>
          {res.stale && !res.narrative && <Banner kind="warn">{t('The changes moved on since this guide was written.')}</Banner>}
          <p className="rg-summary">{guide.summary}</p>
          {guide.order.length > 0 && <><h3>{t('Read in this order')}</h3><ol className="rg-stops">{guide.order.map(stop)}</ol></>}
          {guide.checks.length > 0 && <><h3>{t('Look closely')}</h3><ul>{guide.checks.map((c, i) => <li key={i}>{c}</li>)}</ul></>}
          {risky.length > 0 && <><h3>{t('Risky paths not listed above')}</h3><ul className="rg-stops">{risky.slice(0, 20).map((f) => stop(f.path))}</ul></>}
          <div className="rg-foot">{button}<span>{guide.model.split(':').pop()}</span></div>
        </>
      )}
    </div>
  )
}
