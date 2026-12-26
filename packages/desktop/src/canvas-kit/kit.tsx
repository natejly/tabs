// The `boathouse/canvas` module: small neutral components for agent-written canvases. State persists per canvas through the host (see runtime.tsx).
import katex from 'katex'
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'

type Listener = () => void
const state: Record<string, unknown> = {}
const subs = new Set<Listener>()
const notify = () => subs.forEach((f) => f())
/** Host -> canvas: replace the whole persisted state. */
export const loadState = (s: Record<string, unknown>) => { for (const k of Object.keys(state)) delete state[k]; Object.assign(state, s); notify() }
let post: (key: string, value: unknown) => void = () => {}
export const onSet = (f: typeof post) => { post = f }
/** Canvas -> host: put a quoted line in the owner's message box. The host takes it only right after a click in this page, and never sends it. */
// includeUserActivation: the browser tells the host whether the owner acted in this frame, which a page cannot fake.
export const draft = (text: string): void => { parent.postMessage({ t: 'canvas-draft', text: String(text) }, { targetOrigin: '*', includeUserActivation: true } as WindowPostMessageOptions) }
/** Export (PDF) mode: the page renders everything expanded and is read-only toward the host. Sections ignore their saved open state here, and nothing is posted back, so the saved state is never overwritten. */
let exporting = false
export const setExporting = (v: boolean) => { exporting = v }

/** Like useState, but persisted per canvas (survives reloads and new versions). `value` must be JSON-serialisable. */
export function useCanvasState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const cur = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => state[key], () => state[key])
  const val = (cur === undefined ? initial : cur) as T
  const set = (v: T | ((p: T) => T)) => {
    const next = typeof v === 'function' ? (v as (p: T) => T)((state[key] === undefined ? initial : state[key]) as T) : v
    state[key] = next
    if (!exporting) post(key, next)
    notify()
  }
  return [val, set]
}

export function Section({ id, title, defaultOpen = true, children }: { id: string; title: ReactNode; defaultOpen?: boolean; children?: ReactNode }) {
  const [saved, setOpen] = useCanvasState(`section:${id}`, defaultOpen)
  const open = exporting || saved
  return (
    <section className="bh-section">
      <button className="bh-section-head" aria-expanded={open} onClick={() => setOpen(!open)}><span className="bh-caret">{open ? '▾' : '▸'}</span>{title}</button>
      {open && <div className="bh-section-body">{children}</div>}
    </section>
  )
}

export function Checkbox({ id, label, defaultChecked = false }: { id: string; label: ReactNode; defaultChecked?: boolean }) {
  const [on, setOn] = useCanvasState(`check:${id}`, defaultChecked)
  return <label className="bh-check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> <span className={on ? 'bh-done' : ''}>{label}</span></label>
}

export function Checklist({ id, items }: { id: string; items: string[] }) {
  return <div className="bh-checklist">{items.map((t, i) => <Checkbox key={i} id={`${id}:${i}`} label={t} />)}</div>
}

export function Table({ columns, rows, sortable = true }: { columns: string[]; rows: (string | number)[][]; sortable?: boolean }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  const shown = useMemo(() => {
    if (!sort) return rows
    const { col, dir } = sort
    return [...rows].sort((a, b) => (typeof a[col] === 'number' && typeof b[col] === 'number' ? (a[col] as number) - (b[col] as number) : String(a[col]).localeCompare(String(b[col]))) * dir)
  }, [rows, sort])
  return (
    <table className="bh-table">
      <thead><tr>{columns.map((c, i) => (
        <th key={i} className={sortable ? 'bh-sort' : ''} onClick={() => sortable && setSort(sort?.col === i ? { col: i, dir: (-sort.dir) as 1 | -1 } : { col: i, dir: 1 })}>
          {c}{sort?.col === i ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
        </th>
      ))}</tr></thead>
      <tbody>{shown.map((r, i) => <tr key={i}>{columns.map((_, j) => <td key={j} className={typeof r[j] === 'number' ? 'bh-num' : ''}>{r[j]}</td>)}</tr>)}</tbody>
    </table>
  )
}

type Pt = { label: string; value: number }
const W = 480, PAD = { l: 40, r: 12, t: 12, b: 28 }
const COLORS = Array.from({ length: 8 }, (_, i) => `var(--bh-chart-${i + 1})`)
const fmt = (n: number) => (Math.abs(n) >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(+n.toFixed(2)))

export function BarChart({ data, height = 220 }: { data: Pt[]; height?: number }) {
  const max = Math.max(0, ...data.map((d) => d.value)), min = Math.min(0, ...data.map((d) => d.value)), span = max - min || 1
  const y = (v: number) => PAD.t + ((max - v) / span) * (height - PAD.t - PAD.b)
  const bw = (W - PAD.l - PAD.r) / Math.max(1, data.length)
  return (
    <svg className="bh-chart" viewBox={`0 0 ${W} ${height}`} role="img">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} className="bh-axis" />
      <text x={PAD.l - 4} y={y(max) + 4} textAnchor="end" className="bh-tick">{fmt(max)}</text>
      {min < 0 && <text x={PAD.l - 4} y={y(min)} textAnchor="end" className="bh-tick">{fmt(min)}</text>}
      {data.map((d, i) => (
        <g key={i}>
          <rect x={PAD.l + i * bw + bw * 0.15} width={bw * 0.7} y={Math.min(y(d.value), y(0))} height={Math.abs(y(d.value) - y(0))} fill={COLORS[0]}><title>{`${d.label}: ${d.value}`}</title></rect>
          <text x={PAD.l + i * bw + bw / 2} y={height - 10} textAnchor="middle" className="bh-tick">{d.label}</text>
        </g>
      ))}
    </svg>
  )
}

/** One series via `data`, several via `series` (shared x labels from the first). */
export function LineChart({ data, series, height = 220 }: { data?: Pt[]; series?: { name: string; data: Pt[] }[]; height?: number }) {
  const all = series ?? [{ name: '', data: data ?? [] }]
  const vals = all.flatMap((s) => s.data.map((d) => d.value))
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals), span = max - min || 1
  const labels = all[0]?.data.map((d) => d.label) ?? []
  const x = (i: number) => PAD.l + (labels.length < 2 ? (W - PAD.l - PAD.r) / 2 : (i / (labels.length - 1)) * (W - PAD.l - PAD.r))
  const y = (v: number) => PAD.t + ((max - v) / span) * (height - PAD.t - PAD.b)
  return (
    <svg className="bh-chart" viewBox={`0 0 ${W} ${height}`} role="img">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} className="bh-axis" />
      <text x={PAD.l - 4} y={y(max) + 4} textAnchor="end" className="bh-tick">{fmt(max)}</text>
      {min < 0 && <text x={PAD.l - 4} y={y(min)} textAnchor="end" className="bh-tick">{fmt(min)}</text>}
      {labels.map((l, i) => <text key={i} x={x(i)} y={height - 10} textAnchor="middle" className="bh-tick">{l}</text>)}
      {all.map((s, k) => (
        <g key={k} stroke={COLORS[k % COLORS.length]} fill={COLORS[k % COLORS.length]}>
          <polyline fill="none" strokeWidth={2} points={s.data.map((d, i) => `${x(i)},${y(d.value)}`).join(' ')} />
          {s.data.map((d, i) => <circle key={i} cx={x(i)} cy={y(d.value)} r={3}><title>{`${s.name ? s.name + ' ' : ''}${d.label}: ${d.value}`}</title></circle>)}
        </g>
      ))}
      {series && <g className="bh-tick">{series.map((s, k) => <text key={k} x={PAD.l + 4 + k * 90} y={PAD.t + 8} fill={COLORS[k % COLORS.length]}>{s.name}</text>)}</g>}
    </svg>
  )
}

function MathTex({ tex, block = false }: { tex: string; block?: boolean }) {
  const html = useMemo(() => katex.renderToString(tex, { displayMode: block, throwOnError: false, output: 'html' }), [tex, block])
  return block ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span dangerouslySetInnerHTML={{ __html: html }} />
}

export const CSS = `
:root{color-scheme:light dark;--bh-bg:#fff;--bh-fg:#1c1c1e;--bh-mute:#6b6b70;--bh-line:#d9d9de;--bh-accent:#3b6fd4;--bh-soft:#f4f4f6;--bh-chart-1:#1f66d1;--bh-chart-2:#c2561a;--bh-chart-3:#17794a;--bh-chart-4:#7a4fd1;--bh-chart-5:#c4357f;--bh-chart-6:#0f857f;--bh-chart-7:#8f6b00;--bh-chart-8:#c23b36}
@media (prefers-color-scheme:dark){:root{--bh-bg:#1b1b1e;--bh-fg:#ececf0;--bh-mute:#9a9aa2;--bh-line:#3a3a40;--bh-accent:#6e9bf0;--bh-soft:#26262b;--bh-chart-1:#62a8ff;--bh-chart-2:#f08a4b;--bh-chart-3:#4cc38a;--bh-chart-4:#b48cff;--bh-chart-5:#f27fb5;--bh-chart-6:#3fc7c0;--bh-chart-7:#e5c03d;--bh-chart-8:#f2706b}}
body{margin:0;padding:16px;background:var(--bh-bg);color:var(--bh-fg);font:14px/1.5 -apple-system,system-ui,sans-serif}
h1,h2,h3{line-height:1.25}a{color:var(--bh-accent)}
button,input,select,textarea{font:inherit;color:inherit}button{background:var(--bh-soft);border:1px solid var(--bh-line);border-radius:8px;padding:4px 12px;cursor:pointer}button:hover{border-color:var(--bh-accent)}
.bh-section{border:1px solid var(--bh-line);border-radius:8px;margin:8px 0}
.bh-section-head{all:unset;display:block;box-sizing:border-box;width:100%;padding:8px 12px;font-weight:600;cursor:pointer}
.bh-caret{display:inline-block;width:1.2em;color:var(--bh-mute)}
.bh-section-body{padding:4px 12px 12px}
.bh-check{display:block;padding:2px 0;cursor:pointer}.bh-done{text-decoration:line-through;color:var(--bh-mute)}
.bh-table{border-collapse:collapse;width:100%}.bh-table th,.bh-table td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--bh-line)}
.bh-table th{background:var(--bh-soft)}.bh-sort{cursor:pointer;user-select:none}.bh-num{text-align:right!important;font-variant-numeric:tabular-nums}
.bh-chart{display:block;width:100%;max-width:640px;height:auto}.bh-axis{stroke:var(--bh-line)}.bh-tick{fill:var(--bh-mute);font-size:11px}
.bh-err{white-space:pre-wrap;color:#c0392b;font:12px/1.4 ui-monospace,monospace}
`
export { MathTex as Math }
