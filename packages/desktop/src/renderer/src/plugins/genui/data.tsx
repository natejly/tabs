import { Button } from '../../ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/icons'
import { MermaidBlock } from '../../components/MermaidBlock'
import { PickChart, type Picked, type TipData } from '../../../../canvas-kit/chartPick'
import type { CP } from './GenUi'
import {
  barGeometry, cellText, drawMath, fmtNumber, fmtTick, FILTER_MIN_ROWS, lineGeometry, nextSort, normCols, normSeries, pieGeometry, PLOT, show, statChange, tableView, MAX_TEX,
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
      <Source of={p.source} />
      {((v.capped && all) || filter) && <p className="hint">{v.capped && all ? `Showing ${Math.min(v.total, 500)} of ${v.total} rows` : ''}{v.capped && all && filter ? ' · ' : ''}{filter ? `${v.rows.length} match` : ''}</p>}
    </div>
  )
}

const color = (i: number) => `var(--chart-${(i % 8) + 1})`
/** The chart's own width in px (ResizeObserver), so the SVG is drawn at 1:1 and text keeps its size on any card width. */
function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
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

/** One muted line under a chart or table: where the figures came from. */
const Source = ({ of }: { of: unknown }) => (show(of).trim() ? <p className="gu-source">{t('Source: {source}', { source: show(of).slice(0, 200) })}</p> : null)

export function Chart({ p }: CP) {
  const [ref, width] = useWidth()
  const plot = { ...PLOT, w: width, h: Math.round(Math.min(340, Math.max(180, width * 0.5))) }
  const { labels, series } = normSeries(p.labels, p.series)
  const type = p.type === 'line' || p.type === 'pie' ? p.type : 'bar'
  const W = plot.w, H = plot.h
  if (!series.length || !labels.length) return <div className="gu-ph">{t('No data')}</div>
  const pie = type === 'pie'
  const legend = pie ? labels.map((l, i) => ({ name: l, color: color(i) })) : series.length > 1 ? series.map((s, i) => ({ name: s.name, color: color(i) })) : []
  const cx = W / 2, cy = H / 2, r = Math.min(W, H) / 2 - 12
  const slicesOf = (off: ReadonlySet<number>) => pieGeometry(series[0]!.values.map((v, i) => (off.has(i) ? null : v)), cx, cy, r)
  const geo = (off: ReadonlySet<number>) => {
    const ids = series.map((_, i) => i).filter((i) => !off.has(i)), shown = ids.map((i) => series[i]!)
    return { ids, g: type === 'bar' ? barGeometry(labels, shown, plot) : lineGeometry(labels, shown, plot) }
  }
  const bandX = (i: number) => plot.l + ((i + 0.5) * (W - plot.l - plot.r)) / labels.length
  const sliceX = (i: number) => { const sl = slicesOf(new Set()); const total = sl.reduce((a, s) => a + s.frac, 0); let at = 0; for (const s of sl) { if (s.i === i) return cx + (r / 2) * Math.sin((at + s.frac / 2) * 2 * Math.PI / (total || 1)); at += s.frac } return cx }
  const tip = (i: number, off: ReadonlySet<number>): TipData => {
    if (pie) {
      const s = slicesOf(off).find((x) => x.i === i)
      return { title: labels[i]!, rows: [{ color: color(i), name: series[0]!.name, value: s ? `${fmtNumber(s.v)} (${Math.round(s.frac * 1000) / 10}%)` : series[0]!.values[i] === null ? t('No data') : fmtNumber(series[0]!.values[i]) }] }
    }
    return { title: labels[i]!, rows: series.flatMap((s, k) => (off.has(k) || s.values[i] === null ? [] : [{ color: color(k), name: s.name, value: fmtNumber(s.values[i]) }])) }
  }
  const cls = (dim: boolean) => (dim ? 'gu-mark gu-dim' : 'gu-mark')
  const body = ({ pick, off, dim, dimSeries }: Picked) => {
    if (pie) return slicesOf(off).map((s) => (s.full
      ? <circle key={s.i} data-i={s.i} className={cls(dim(0, s.i))} cx={cx} cy={cy} r={r} style={{ fill: color(s.i) }} />
      : <path key={s.i} data-i={s.i} className={cls(dim(0, s.i))} d={s.d} style={{ fill: color(s.i), stroke: 'var(--surface-2)', strokeWidth: 1 }} />))
    const { ids, g } = geo(off)
    const every = Math.ceil(labels.length / 8)
    return (
      <>
        {g.scale.ticks.map((t) => (
          <g key={t}>
            <line x1={plot.l} x2={W - plot.r} y1={g.y(t)} y2={g.y(t)} style={{ stroke: 'var(--border)' }} />
            <text x={plot.l - 6} y={g.y(t)} dy="0.32em" textAnchor="end" className="gu-tick">{fmtTick(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={bandX(i)} y={H - 10} textAnchor="middle" className="gu-tick">{l.length > 12 ? l.slice(0, 11) + '…' : l}</text>)}
        {type === 'line' && pick !== null && <line className="gu-cross" x1={bandX(pick)} x2={bandX(pick)} y1={plot.t} y2={H - plot.b} />}
        {'bars' in g
          ? g.bars.map((b) => <rect key={`${ids[b.s]}-${b.i}`} data-s={ids[b.s]} className={cls(dim(ids[b.s]!, b.i))} x={b.x} y={b.y} width={Math.max(1, b.w - 1)} height={b.h} rx={2} style={{ fill: color(ids[b.s]!) }} />)
          : g.lines.map((l) => {
            const k = ids[l.s]!
            return (
              <g key={k}>
                <path data-s={k} className={cls(dimSeries(k))} d={l.d} fill="none" style={{ stroke: color(k), strokeWidth: 2 }} />
                {l.pts.map((pt) => <circle key={pt.i} data-s={k} className={cls(dim(k, pt.i))} cx={pt.x} cy={pt.y} r={pt.i === pick ? 5 : 3} style={{ fill: color(k) }} />)}
              </g>
            )
          })}
      </>
    )
  }
  return (
    <div className="gu-fig" ref={ref}>
      <PickChart cls="gu" label={t('{type} chart: {names}', { type, names: series.map((s) => s.name).join(', ') })} width={W} height={H}
        count={labels.length} bandX={pie ? sliceX : bandX} slices={pie} legend={legend} tip={tip}>{body}</PickChart>
      <Source of={p.source} />
    </div>
  )
}

/** The change against `previous`: percent of it, or points when the value is itself a percent. */
export function Stat({ p }: CP) {
  const v = typeof p.value === 'number' ? fmtNumber(p.value) : show(p.value)
  const c = statChange(p.value, p.previous, p.unit)
  const good = c && c.dir && (p.goodWhen === 'up' || p.goodWhen === 'down') ? (c.dir === p.goodWhen ? ' ok' : ' bad') : ''
  return (
    <div className="gu-stat">
      <span className="gu-label">{show(p.label)}</span>
      <span className={`gu-stat-v tnum${toneCls(p)}`}>{v}{p.unit !== undefined && p.unit !== null && <small> {show(p.unit)}</small>}</span>
      {c && (
        <span className="gu-change tnum">
          <span className={`gu-delta${good}`}>{c.dir && <span aria-hidden="true">{c.dir === 'up' ? '▲ ' : '▼ '}</span>}{c.dir === null ? t('No change') : c.points ? t('{n} pts', { n: c.text }) : c.text}</span>
          {' '}{t('from {n}', { n: fmtNumber(p.previous) })}
        </span>
      )}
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
