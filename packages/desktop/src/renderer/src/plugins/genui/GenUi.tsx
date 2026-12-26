import { evalAction, evalExpr, makeEnv, MAX_DEPTH, parseBui, TooHeavy, type ElNode, type Expr } from '@boathouse/protocol'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { useEffect, useId, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import { Combobox, Switch, Button as UiButton, Checkbox as UiCheckbox, Tabs as UiTabs } from '../../ui'
import { Image, Link, useOpen } from './safe'
import { Chart, Code, Diagram, MathBlock, Stat, Table } from './data'
import { bag, cleanData, coerceBind, seedState, sendPayload, show, type BindKind, type Vars } from './logic'
import { t } from '../../../../shared/i18n'

export interface GenUiProps {
  /** BUI source. A partial stream prefix is fine with `streaming`: unresolved parts draw as skeletons. */
  spec: string
  data?: unknown
  /** Saved owner state; only declared `$vars` are used. */
  initialState?: Vars
  /** Debounced owner-state save. */
  onState?(state: Vars): void
  /** A button's @ToAssistant. Reject to show the error on the button. */
  onSend?(label: string, state?: Vars): Promise<unknown> | void
  streaming?: boolean
  agentId?: string
  /** The message a button already sent for this version: send buttons stop, and the widget says so. */
  answered?: string
  /** Built in a turn that read untrusted content: links ask "Open <host>?" first. */
  tainted?: boolean
}

type P = Record<string, unknown>
type Item = { skel: true } | { el: ElNode } | { text: string }
interface Ctx {
  state: Vars
  data: unknown
  streaming: boolean
  agentId?: string
  tainted?: boolean
  answered: boolean
  set(sets: Vars, resets: string[]): void
  send(label: string, state?: Vars): Promise<unknown> | void
  /** Elements this render pass may still create (shared by every node; Each can fan out without bound otherwise). */
  left: { n: number }
}
export interface CP { el: ElNode; p: P; items: Item[]; ctx: Ctx; depth: number }

const MAX_ITEMS = 2000
const MAX_RENDER_NODES = 5000
const env = (ctx: Ctx) => makeEnv(ctx.state, ctx.data)
const isNode = (v: unknown): v is ElNode =>
  !!v && typeof v === 'object' && (v as ElNode).k === 'El' && Object.hasOwn(IMPL, (v as ElNode).name) && !!(v as ElNode).props && typeof (v as ElNode).props === 'object'

/** Child slots: element, unresolved reference (skeleton), or text. Evaluated values only become elements if they are real parse-tree nodes. */
function toItems(e: Expr | undefined, ctx: Ctx): Item[] {
  const out: Item[] = []
  const flat = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(flat)
    else if (isNode(v)) out.push({ el: v })
    else if (v !== null && v !== undefined && typeof v !== 'object') out.push({ text: String(v) })
  }
  const add = (x: Expr) => {
    if (x.k === 'Ref') out.push({ skel: true })
    else if (x.k === 'Arr') x.els.forEach(add)
    else if (x.k === 'El') out.push({ el: x })
    else flat(evalExpr(x, env(ctx)))
  }
  if (e) add(e)
  return out.length > MAX_ITEMS ? out.slice(0, MAX_ITEMS) : out
}

export const Skel = ({ tall }: { tall?: boolean }) => <div className={`gu-skel${tall ? ' tall' : ''}`} aria-hidden="true" />
const Heavy = () => <div className="gu-heavy" role="note">{t('Too heavy to draw')}</div>

function Kids({ items, ctx, depth }: { items: Item[]; ctx: Ctx; depth: number }) {
  return <>{items.map((it, i) => ('skel' in it ? <Skel key={i} /> : 'text' in it ? <span key={i}>{it.text}</span> : <Node key={it.el.key ?? i} el={it.el} ctx={ctx} depth={depth + 1} />))}</>
}

const SLOTS = new Set(['children', 'tabs', 'action'])
function Node({ el, ctx, depth }: { el: ElNode; ctx: Ctx; depth: number }) {
  // Each node is charged once, when it first draws; a node over budget (or too deep) draws "Too heavy" without evaluating anything.
  const over = useRef<boolean>()
  if (over.current === undefined) over.current = --ctx.left.n < 0 || depth > MAX_DEPTH + 4
  if (!isNode(el)) return <Skel />
  if (el.partial && ctx.streaming) return <Skel />
  if (over.current) return <Heavy />
  const C = IMPL[el.name]!
  let p: P, items: Item[]
  try {
    p = bag()
    for (const [k, x] of Object.entries(el.props)) if (!SLOTS.has(k)) p[k] = evalExpr(x, env(ctx))
    items = toItems(el.props.children ?? el.props.tabs, ctx)
  } catch (e) {
    if (e instanceof TooHeavy) return <Heavy />
    throw e
  }
  return <C el={el} p={p} items={items} ctx={ctx} depth={depth} />
}

// ---- helpers ----
const tone = (p: P) => (['good', 'warn', 'bad', 'info', 'muted'].includes(p.tone as string) ? ` ${p.tone as string}` : '')
const gap = (p: P) => (['sm', 'md', 'lg'].includes(p.gap as string) ? (p.gap as string) : 'md')
const bindName = (el: ElNode): string | null => (el.props.bind?.k === 'StateRef' ? el.props.bind.n : null)
const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Reads/writes the `$var` a control is bound to; unbound controls are read-only. */
function useBind(el: ElNode, ctx: Ctx, kind: BindKind, o: { min?: number; max?: number } = {}) {
  const name = bindName(el)
  const value = name !== null && Object.hasOwn(ctx.state, name) ? ctx.state[name] : undefined
  return { value, bound: name !== null, set: (raw: unknown) => name !== null && ctx.set({ [name]: coerceBind(kind, raw, o) }, []) }
}

// ---- layout and text ----
const Stack = ({ p, items, ctx, depth }: CP) => <div className={`gu-stack gap-${gap(p)}`}><Kids items={items} ctx={ctx} depth={depth} /></div>
const Row = ({ p, items, ctx, depth }: CP) => <div className={`gu-row gap-${gap(p)} align-${['start', 'center', 'end'].includes(p.align as string) ? (p.align as string) : 'start'}`}><Kids items={items} ctx={ctx} depth={depth} /></div>
const Grid = ({ p, items, ctx, depth }: CP) => (
  <div className="gu-grid" style={{ '--cols': Math.min(12, Math.max(1, Math.trunc(numOr(p.cols, 2)))) } as CSSProperties}><Kids items={items} ctx={ctx} depth={depth} /></div>
)
const Card = ({ p, items, ctx, depth }: CP) => (
  <section className="gu-card">{p.title !== undefined && p.title !== null && <h3 className="gu-card-title">{show(p.title)}</h3>}<div className="gu-stack gap-md"><Kids items={items} ctx={ctx} depth={depth} /></div></section>
)
function Tabs({ items, ctx, depth }: CP) {
  const [i, setI] = useState(0)
  const tabs = items.flatMap((it) => ('el' in it && it.el.name === 'Tab' ? [it.el] : []))
  const label = (t: ElNode) => { try { return show(evalExpr(t.props.label ?? { k: 'Null' }, env(ctx))) } catch { return '' } }
  const cur = tabs[Math.min(i, tabs.length - 1)]
  if (!tabs.length) return items.some((x) => 'skel' in x) ? <Skel tall /> : null
  return (
    <div className="gu-tabs">
      <UiTabs className="gu-tabbar" label={t('Tabs')} value={String(Math.min(i, tabs.length - 1))} onChange={(v) => setI(Number(v))} tabs={tabs.map((t, n) => ({ value: String(n), label: label(t) }))} />
      <div className="gu-tabpanel" role="tabpanel">{cur && <Node el={cur} ctx={ctx} depth={depth + 1} />}</div>
    </div>
  )
}
const Tab = ({ items, ctx, depth }: CP) => <div className="gu-stack gap-md"><Kids items={items} ctx={ctx} depth={depth} /></div>
const Accordion = ({ p, items, ctx, depth }: CP) => (
  <details className="gu-accordion"><summary>{show(p.title)}</summary><div className="gu-stack gap-md"><Kids items={items} ctx={ctx} depth={depth} /></div></details>
)
const Divider = () => <hr className="gu-divider" />
const Heading = ({ p }: CP) => {
  const L = (['h2', 'h3', 'h4'] as const)[Math.min(3, Math.max(1, Math.trunc(numOr(p.level, 1)))) - 1]!
  return <L className="gu-heading">{show(p.text)}</L>
}
const Text = ({ p }: CP) => <p className={`gu-text${tone(p)}`}>{show(p.text)}</p>
const Tag = ({ p }: CP) => <span className={`gu-tag${tone(p)}`}>{show(p.text)}</span>
const Progress = ({ p }: CP) => {
  const max = numOr(p.max, 100) || 100, v = Math.min(max, Math.max(0, numOr(p.value, 0)))
  return (
    <div className="gu-progress">
      {p.label !== undefined && p.label !== null && <span className="gu-label">{show(p.label)}</span>}
      <div className="gu-bar" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={v} aria-label={show(p.label) || t('Progress')}><div style={{ '--p': v / max } as CSSProperties} /></div>
    </div>
  )
}

// ---- inputs ----
function Field({ label, children, id }: { label: ReactNode; children: ReactNode; id: string }) {
  return <div className="gu-field"><label htmlFor={id}>{label}</label>{children}</div>
}
const Input = ({ el, p, ctx }: CP) => {
  const id = useId(), b = useBind(el, ctx, 'text')
  return <Field label={show(p.label)} id={id}><input id={id} className="input" type="text" value={show(b.value)} placeholder={p.placeholder === undefined ? undefined : show(p.placeholder)} readOnly={!b.bound} onChange={(e) => b.set(e.target.value)} /></Field>
}
const NumberInput = ({ el, p, ctx }: CP) => {
  const id = useId(), o = { min: typeof p.min === 'number' ? p.min : undefined, max: typeof p.max === 'number' ? p.max : undefined }, b = useBind(el, ctx, 'number', o)
  return <Field label={show(p.label)} id={id}><input id={id} className="input tnum" type="number" min={o.min} max={o.max} step={typeof p.step === 'number' ? p.step : undefined} value={typeof b.value === 'number' ? b.value : ''} readOnly={!b.bound} onChange={(e) => b.set(e.target.value)} /></Field>
}
const Select = ({ el, p, ctx }: CP) => {
  const id = useId(), b = useBind(el, ctx, 'select')
  const options = (Array.isArray(p.options) ? p.options : []).slice(0, 500).map(show)
  return <Field label={show(p.label)} id={id}><Combobox id={id} label={show(p.label)} value={show(b.value)} options={[...new Set(options)]} onChange={b.set} /></Field>
}
const Slider = ({ el, p, ctx }: CP) => {
  const id = useId(), min = numOr(p.min, 0), max = numOr(p.max, 100), b = useBind(el, ctx, 'number', { min, max })
  const v = typeof b.value === 'number' ? b.value : min
  return <Field label={show(p.label)} id={id}><input id={id} type="range" min={min} max={max} step={numOr(p.step, 1) || 1} value={v} disabled={!b.bound} onChange={(e) => b.set(e.target.value)} /></Field>
}
const Checkbox = ({ el, p, ctx }: CP) => {
  const b = useBind(el, ctx, 'bool')
  return <UiCheckbox disabled={!b.bound} className="gu-check" checked={b.value === true} onChange={(v) => b.set(v)} label={<><span>{show(p.label)}</span></>} />
}
const SwitchC = ({ el, p, ctx }: CP) => {
  const b = useBind(el, ctx, 'bool')
  return <div className="gu-check"><Switch checked={b.value === true} label={show(p.label)} disabled={!b.bound} onChange={b.set} /><span>{show(p.label)}</span></div>
}
const DatePicker = ({ el, p, ctx }: CP) => {
  const id = useId(), b = useBind(el, ctx, 'date')
  return <Field label={show(p.label)} id={id}><input id={id} className="input" type="date" value={typeof b.value === 'string' ? b.value : ''} readOnly={!b.bound} onChange={(e) => b.set(e.target.value)} /></Field>
}

function Button({ el, p, ctx }: CP) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const alive = useRef(true)
  const o = useOpen(ctx)
  useEffect(() => () => { alive.current = false }, [])
  const sends = (a: Expr): boolean => (a.k === 'Comp' && (a.name === 'ToAssistant' || a.args.some(sends))) || (a.k === 'Arr' && a.els.some(sends))
  const spent = ctx.answered && !!el.props.action && sends(el.props.action)
  const click = async () => {
    setErr(null)
    if (!el.props.action) return
    let r
    try { r = evalAction(el.props.action, env(ctx)) } catch (e) { return setErr(e instanceof TooHeavy ? 'Too heavy to draw' : 'Could not run this') }
    ctx.set(r.sets, r.resets)
    if (r.open !== undefined && !o.ask(r.open)) setErr(`Link not allowed: ${r.open.slice(0, 200)}`)
    if (r.send) {
      const { label, state } = sendPayload(r.send)
      setBusy(true)
      try { await ctx.send(label, state) } catch (e) { if (alive.current) setErr(errText(e)) } finally { if (alive.current) setBusy(false) }
    }
  }
  return (
    <span className="gu-button">
      <UiButton type="button" loading={busy} disabled={busy || spent} onClick={() => void click()} variant={p.variant === 'primary' ? 'primary' : p.variant === 'danger' ? 'danger' : undefined}>{show(p.label)}</UiButton>
      {err && <span className="gu-err" role="alert">{err}</span>}
      {o.confirm}
    </span>
  )
}

const IMPL: Record<string, ComponentType<CP>> = {
  Stack, Row, Grid, Card, Tabs, Tab, Accordion, Divider, Heading, Text, Tag, Progress,
  Input, NumberInput, Select, Slider, Checkbox, Switch: SwitchC, DatePicker, Button,
  Table, Chart, Stat, Math: MathBlock, Diagram, Code, Link, Image,
}

const SAVE_MS = 600

/** Draws a BUI spec. Holds `$var` state; evaluation never throws except "Too heavy to draw" for the affected subtree. */
export function GenUi({ spec, data, initialState, onState, onSend, streaming = false, agentId, tainted = false, answered }: GenUiProps) {
  const parse = useMemo(() => parseBui(spec, { complete: !streaming }), [spec, streaming])
  const clean = useMemo(() => cleanData(data), [data])
  const [vars, setVars] = useState<Vars>(() => cleanData(initialState ?? {}) as Vars)
  const state = useMemo(() => seedState(parse.states as Vars, vars), [parse.states, vars])
  const latest = useRef({ state, onState })
  latest.current = { state, onState }
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (streaming) return
    const t = setTimeout(() => latest.current.onState?.(latest.current.state), SAVE_MS)
    return () => clearTimeout(t)
  }, [vars, streaming])

  const ctx: Ctx = {
    state, data: clean, streaming, agentId, tainted, answered: answered !== undefined,
    set: (sets, resets) => setVars((cur) => {
      const n = bag()
      for (const k of Object.keys(cur)) if (!resets.includes(k)) n[k] = cur[k]
      for (const k of Object.keys(sets)) n[k] = sets[k]
      return n
    }),
    send: (label, st) => onSend?.(label, st),
    left: { n: MAX_RENDER_NODES },
  }
  return (
    <div className="gu genui" data-streaming={streaming || undefined}>
      {parse.root ? <Node el={parse.root} ctx={ctx} depth={0} /> : streaming ? <Skel tall /> : <p className="hint">{t('This could not be drawn.')}</p>}
      {answered !== undefined && <p className="gu-answered" role="status"><Icon name="check" size={13} /> <span className="truncate">{t('Answered: {answer}', { answer: answered })}</span></p>}
    </div>
  )
}
