import { Button } from '../../ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/icons'
import { MermaidBlock } from '../../components/MermaidBlock'
import type { CP } from './GenUi'
import {
  barGeometry, cellText, drawMath, fmtNumber, fmtTick, FILTER_MIN_ROWS, lineGeometry, nextSort, normCols, normSeries, pieGeometry, PLOT, show, tableView, MAX_TEX,
  type Sort,
} from './logic'
import { t } from '../../../../shared/i18n'

const toneCls = (p: Record<string, unknown>) => (['good', 'warn', 'bad', 'info', 'muted'].includes(p.tone as string) ? ` ${p.tone as string}` : '')

const FIRST_ROWS = 20 // a long table starts short, so a reply stays readable without its own scrollbar

/** A heading and its sort arrow. Number columns take the arrow in front, so the words stay flush with the figures under them. */
function sortLabel(label: ReactNode, num: boolean, dir: 'asc' | 'desc' | undefined) {
  const tri = dir === 'asc' ? '▲' : '▼'
  const mark = dir ? (num ? `${tri} ` : ` ${tri}`) : <span className="gu-sort" aria-hidden="true" />
  return num ? <>{mark}{label}</> : <>{label}{mark}</>
}

export function Table({ p }: CP) {
  const cols = normCols(p.columns)
  const [sort, setSort] = useState<Sort>(null)
  const [filter, setFilter] = useState('')
  const [all, setAll] = useState(false)
  const rawCount = Array.isArray(p.rows) ? p.rows.length : 0
  const v = tableView(p.rows, cols, sort, filter)
  return (
    <div className="gu-table-wrap">
      {rawCount > FILTER_MIN_ROWS && <input className="input gu-filter" type="search" placeholder={t('Filter rows')} aria-label={t('Filter rows')} value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="gu-table-scroll">
        <table className="gu-table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={c.type === 'number' ? 'num' : ''} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => setSort(nextSort(sort, c.key))}>{sortLabel(c.label, c.type === 'number', sort?.key === c.key ? sort.dir : undefined)}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(all ? v.rows : v.rows.slice(0, FIRST_ROWS)).map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.key} className={c.type === 'number' ? 'num tnum' : ''}>{cellText(r, c)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {!all && v.rows.length > FIRST_ROWS && <Button type="button" className="gu-more" onClick={() => setAll(true)} variant="ghost" size="sm">{t('Show all {n} rows', { n: v.rows.length })}</Button>}
      {((v.capped && all) || filter) && <p className="hint">{v.capped && all ? `Showing ${Math.min(v.total, 500)} of ${v.total} rows` : ''}{v.capped && all && filter ? ' · ' : ''}{filter ? `${v.rows.length} match` : ''}</p>}
    </div>
  )
}

const color = (i: number) => `var(--chart-${(i % 8) + 1})`
/** The chart's own width in px (ResizeObserver), so the SVG is drawn at 1:1 and text keeps its size on any card width. */
function useWidth(): [React.RefObject<HTMLElement>, number] {
  const ref = useRef<HTMLElement>(null)
  const [w, setW] = useState(PLOT.w)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setW(Math.round(Math.min(900, Math.max(240, el.clientWidth || PLOT.w)))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export function Chart({ p }: CP) {
  const [ref, width] = useWidth()
  const plot = { ...PLOT, w: width, h: Math.round(Math.min(340, Math.max(180, width * 0.5))) }
  const { labels, series } = normSeries(p.labels, p.series)
  const type = p.type === 'line' || p.type === 'pie' ? p.type : 'bar'
  const W = plot.w, H = plot.h
  const legend = type === 'pie' ? labels.map((l, i) => ({ name: l, c: i })) : series.map((s, i) => ({ name: s.name, c: i }))
  if (!series.length || !labels.length) return <div className="gu-ph">{t('No data')}</div>
  let body
  if (type === 'pie') {
    const vals = series[0]!.values
    body = pieGeometry(vals, W / 2, H / 2, Math.min(W, H) / 2 - 12).map((s) => {
      const tip = <title>{`${labels[s.i]}: ${fmtNumber(s.v)} (${Math.round(s.frac * 1000) / 10}%)`}</title>
      return s.full ? <circle key={s.i} cx={W / 2} cy={H / 2} r={Math.min(W, H) / 2 - 12} style={{ fill: color(s.i) }}>{tip}</circle> : <path key={s.i} d={s.d} style={{ fill: color(s.i), stroke: 'var(--surface-2)', strokeWidth: 1 }}>{tip}</path>
    })
  } else {
    const g = type === 'bar' ? barGeometry(labels, series, plot) : lineGeometry(labels, series, plot)
    const every = Math.ceil(labels.length / 8)
    body = (
      <>
        {g.scale.ticks.map((t) => (
          <g key={t}>
            <line x1={plot.l} x2={W - plot.r} y1={g.y(t)} y2={g.y(t)} style={{ stroke: 'var(--border)' }} />
            <text x={plot.l - 6} y={g.y(t)} dy="0.32em" textAnchor="end" className="gu-tick">{fmtTick(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={g.bandX(i)} y={H - 10} textAnchor="middle" className="gu-tick">{l.length > 12 ? l.slice(0, 11) + '…' : l}</text>)}
        {'bars' in g
          ? g.bars.map((b) => <rect key={`${b.s}-${b.i}`} x={b.x} y={b.y} width={Math.max(1, b.w - 1)} height={b.h} rx={2} style={{ fill: color(b.s) }}><title>{`${series[b.s]!.name}, ${labels[b.i]}: ${fmtNumber(b.v)}`}</title></rect>)
          : g.lines.map((l) => (
            <g key={l.s}>
              <path d={l.d} fill="none" style={{ stroke: color(l.s), strokeWidth: 2 }} />
              {l.pts.map((pt) => <circle key={pt.i} cx={pt.x} cy={pt.y} r={3} style={{ fill: color(l.s) }}><title>{`${series[l.s]!.name}, ${labels[pt.i]}: ${fmtNumber(pt.v)}`}</title></circle>)}
            </g>
          ))}
      </>
    )
  }
  return (
    <figure className="gu-chart" ref={ref as React.RefObject<HTMLElement>}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${type} chart: ${series.map((s) => s.name).join(', ')}`}>{body}</svg>
      {(legend.length > 1 || type === 'pie') && <figcaption className="gu-legend">{legend.map((l) => <span key={l.c}><i style={{ background: color(l.c) }} />{l.name}</span>)}</figcaption>}
    </figure>
  )
}

export function Stat({ p }: CP) {
  const v = typeof p.value === 'number' ? fmtNumber(p.value) : show(p.value)
  return (
    <div className="gu-stat">
      <span className="gu-label">{show(p.label)}</span>
      <span className={`gu-stat-v tnum${toneCls(p)}`}>{v}{p.unit !== undefined && p.unit !== null && <small> {show(p.unit)}</small>}</span>
    </div>
  )
}

/** KaTeX draws its own DOM into the node (no HTML string from us); lazy, so the first paint pays nothing. */
export function MathBlock({ p }: CP) {
  const ref = useRef<HTMLSpanElement>(null)
  const tex = show(p.tex).slice(0, MAX_TEX)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let dead = false
    // @ts-ignore katex's package exports hide the stylesheet from TS (Markdown.tsx gets it via rehype-katex's resolution)
    Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([k]) => { if (!dead && ref.current) drawMath(k.default, tex, ref.current) }).catch(() => !dead && setFailed(true))
    return () => { dead = true }
  }, [tex])
  return failed ? <code className="gu-math">{tex}</code> : <span className="gu-math" ref={ref} aria-label={tex}>{tex}</span>
}

const MAX_SRC = 8000
export function Diagram({ p, ctx }: CP) {
  const src = show(p.src).slice(0, MAX_SRC)
  return <MermaidBlock code={src} pending={ctx.streaming} source={<pre className="viewer-source"><code>{src}</code></pre>} />
}

export function Code({ p }: CP) {
  const code = show(p.code).slice(0, 20000), lang = show(p.lang).slice(0, 20).replace(/[^\w+#.-]/g, '')
  const [copied, setCopied] = useState(false)
  const copy = () => { navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="codeblock-lang">{lang || 'text'}</span>
        <Button type="button" onClick={copy} aria-label={copied ? t('Copied') : t('Copy code')} variant="ghost" size="sm"><Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? t('Copied') : t('Copy')}</Button>
      </div>
      <pre tabIndex={0}><code>{code}</code></pre>
    </div>
  )
}
