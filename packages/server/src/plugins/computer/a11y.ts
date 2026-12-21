/**
 * Accessibility (AT-SPI) for every native window in the box: the host half. The box half is `box-a11y` (docker/box-display), which prints JSON.
 * Two buses, one per user: `box` (the Bot's own apps) and `chrome` (the screen user, owner of Chromium). Both are asked in parallel and merged
 * after the Chromium page map into one numbered list. Everything that comes back is untrusted: parsed strictly, capped again here, redacted.
 */
import { redactSecrets } from '../../redact.js'
import type { ExecArgvOpts, Sandbox } from '../../slots.js'

export type A11yUser = 'bot' | 'screen'
export type Rect = [number, number, number, number]
export interface A11yNode { id: string; role: string; name: string; value: string; states: string[]; rect: Rect; actions: string[] }
export interface A11yWindow { id: string; app: string; title: string; active: boolean; a11y: boolean; rect: Rect | null; nodes: A11yNode[]; user: A11yUser }
/** A numbered element: what the model was shown, and what the box needs to find it again. `name` is the box's own text (for the stale check); `shown` is what the model saw (redacted). */
export interface A11yEntry { n: number; user: A11yUser; id: string; role: string; name: string; shown: string; rect: Rect; states: string[]; actions: string[]; look: number }

export const MAX_NODES = 800
export const MAX_WINDOWS = 40
export const MAX_NAME = 200
export const MAX_VALUE = 400
const MAX_ROLE = 60
const MAX_LINE_NAME = 120
export const ID_RE = /^[A-Za-z0-9_.:/|-]{1,200}$/
const ROLE_RE = /^[a-z][a-z ]{0,59}$/
export const VERBS = ['press', 'focus', 'set_text', 'select', 'expand', 'scroll_to'] as const
export type Verb = (typeof VERBS)[number]
const STATES = new Set(['focused', 'focusable', 'checked', 'selected', 'expanded', 'editable', 'disabled', 'active', 'password'])
export const NO_A11Y = 'There is no accessibility tree on this computer (its image is older than :4). Use the screenshot and coordinates.'
export const NOT_SEEN = 'This window has no accessibility tree (it is not seen): use the screenshot and the keyboard.'

/** For a model that reads the screen as text only: no screenshot to fall back on, so say what is left. */
export const NO_A11Y_TEXT = 'There is no accessibility tree on this computer (its image is older than :4), so apart from a web page you cannot read the screen. You can still type and press keys; use box_shell, or ask the owner for a model with vision.'
export const NOT_SEEN_TEXT = 'No accessibility tree: you can type and press keys but not read it; use box_shell or ask the owner for a model with vision.'
export interface LookOpts {
  first: number
  hasPageMap: boolean
  activeTitle?: string
  noTree?: boolean
  /** Tree mode: say the no-tree sentences without a screenshot to fall back on. */
  text?: boolean
  /** Tokens of text this part of the look may use (undefined: no limit, as before). */
  budget?: number
  /** Only windows whose title or app contains this. */
  window?: string
  /** Only nodes whose role, name or value contains this. */
  query?: string
}

const int = (v: unknown, lo: number, hi: number, what: string): string => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what} must be a whole number from ${lo} to ${hi}`)
  return String(v)
}

/** The helper's argv for one act call. Only whitelisted verbs, ids that match the id shape, and a role and name that are plain data (always --flag=VALUE, so a value starting with "--" stays a value). */
export function a11yArgs(verb: string, e: Pick<A11yEntry, 'id' | 'role' | 'name'>): string[] {
  if (!(VERBS as readonly string[]).includes(verb)) throw new Error(`"${verb}" is not an accessibility action`)
  if (!ID_RE.test(e.id)) throw new Error('that element id is not valid')
  if (!ROLE_RE.test(e.role)) throw new Error('that element role is not valid')
  if (typeof e.name !== 'string' || e.name.length > MAX_NAME || e.name.includes('\0')) throw new Error('that element name is not valid')
  return ['box-a11y', 'act', `--verb=${verb}`, `--id=${e.id}`, `--role=${e.role}`, `--name=${e.name}`]
}
export const atArgs = (x: unknown, y: unknown): string[] => ['box-a11y', 'at', int(x, 0, 1279, 'x'), int(y, 0, 799, 'y')]
export const SNAPSHOT_ARGS = ['box-a11y', 'snapshot']
export const FOCUS_ARGS = ['box-a11y', 'focus']

const isRect = (r: unknown): r is Rect => Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) < 100_000)
const clip = (s: unknown, n: number): string => (typeof s === 'string' ? s.replace(/[\r\n]+/g, ' ').slice(0, n) : '')

/** A node as the box printed it, or undefined when anything is off (it is dropped). A password node never carries its value. */
function node(raw: unknown): A11yNode | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !ID_RE.test(r.id) || typeof r.role !== 'string' || !ROLE_RE.test(r.role) || !isRect(r.rect)) return undefined
  if (r.rect[2] < 1 || r.rect[3] < 1) return undefined
  const states = Array.isArray(r.states) ? r.states.filter((s): s is string => typeof s === 'string' && STATES.has(s)).slice(0, 12) : []
  const actions = Array.isArray(r.actions) ? r.actions.filter((a): a is string => typeof a === 'string').map((a) => clip(a, 30)).slice(0, 8) : []
  const secret = states.includes('password') || r.role === 'password text'
  if (secret && !states.includes('password')) states.push('password')
  return { id: r.id, role: r.role.slice(0, MAX_ROLE), name: clip(r.name, MAX_NAME), value: secret ? '' : clip(r.value, MAX_VALUE), states, rect: r.rect, actions }
}

/** The helper's snapshot, or undefined when it is not one. Malformed nodes and windows are dropped, and the caps are applied again here. */
export function parseSnapshot(output: string, user: A11yUser): { windows: A11yWindow[]; truncated: boolean } | undefined {
  const j = jsonOf(output)
  if (!j || typeof j !== 'object' || (j as { v?: unknown }).v !== 1 || !Array.isArray((j as { windows?: unknown }).windows)) return undefined
  let total = 0
  let truncated = (j as { truncated?: unknown }).truncated === true
  const windows: A11yWindow[] = []
  for (const w of (j as { windows: unknown[] }).windows.slice(0, MAX_WINDOWS)) {
    if (!w || typeof w !== 'object') continue
    const r = w as Record<string, unknown>
    if (typeof r.id !== 'string' || !ID_RE.test(r.id)) continue
    const nodes: A11yNode[] = []
    for (const raw of Array.isArray(r.nodes) ? r.nodes : []) {
      if (total >= MAX_NODES) { truncated = true; break }
      const n = node(raw)
      if (n) { nodes.push(n); total++ }
    }
    windows.push({ id: r.id, app: clip(r.app, 80), title: clip(r.title, MAX_NAME), active: r.active === true, a11y: r.a11y !== false, rect: isRect(r.rect) ? r.rect : null, nodes, user })
  }
  return { windows, truncated }
}

/** The one JSON object in a command's output (the box may add a line of noise). */
export function jsonOf(output: string): unknown {
  const a = output.indexOf('{'), b = output.lastIndexOf('}')
  if (a < 0 || b < a) return undefined
  try { return JSON.parse(output.slice(a, b + 1)) } catch { return undefined }
}

// ---- the registry: element numbers and the Look counter ----

interface Reg { look: number; entries: Map<number, A11yEntry>; windows: A11yWindow[]; noHelper: boolean }
const regs = new Map<string, Reg>()
const reg = (id: string): Reg => regs.get(id) ?? regs.set(id, { look: 0, entries: new Map(), windows: [], noHelper: false }).get(id)!

export const a11yEntry = (agentId: string, n: number): A11yEntry | undefined => regs.get(agentId)?.entries.get(n)
export const lookNumber = (agentId: string): number => regs.get(agentId)?.look ?? 0
/** The windows of the last look (native ones), for deciding which clicks the box can answer for. */
export const lastWindows = (agentId: string): readonly A11yWindow[] => regs.get(agentId)?.windows ?? []
export const centerOfRect = (r: Rect): [number, number] => [Math.min(1279, Math.max(0, Math.round(r[0] + r[2] / 2))), Math.min(799, Math.max(0, Math.round(r[1] + r[3] / 2)))]
export const a11yCenter = (agentId: string, n: number): [number, number] | undefined => { const e = a11yEntry(agentId, n); return e ? centerOfRect(e.rect) : undefined }
/** Drop this Bot's numbers (Bot deleted, box restarted, turn over). */
export function forgetA11y(agentId: string): void { regs.delete(agentId) }

/** `Element [n] is now X, not Y` when the label the model gave no longer matches what the number points at; undefined when it matches or no label was given. */
export function staleLabel(n: number, shown: string | undefined, label: unknown): string | undefined {
  if (typeof label !== 'string' || !label.trim() || shown === undefined) return undefined
  const norm = (s: string) => s.trim().toLowerCase()
  const have = norm(shown), want = norm(label)
  if (have === want || have.includes(want) || (have && want.includes(have))) return undefined
  return `Element [${n}] is now ${JSON.stringify(shown || '(no name)')}, not ${JSON.stringify(label.trim().slice(0, 80))}. Take a new look.`
}

const BUTTONS = new Set(['push button', 'toggle button'])
const shownName = (s: string): string => redactSecrets(s).slice(0, MAX_LINE_NAME)

/** [n] role "name" ="value" {states}, one line per node. A password node shows no value. */
export function renderNode(n: number, a: A11yNode): string {
  const name = shownName(a.name)
  const value = a.states.includes('password') ? '' : redactSecrets(a.value).slice(0, MAX_VALUE)
  const flags = a.states.filter((s) => s !== 'focusable' && s !== 'active')
  return [`[${n}]`, a.role, ...(name ? [JSON.stringify(name)] : []), ...(value ? [`=${JSON.stringify(value)}`] : []), ...(flags.length ? [`{${flags.join(',')}}`] : [])].join(' ')
}

/**
 * Merge the windows of both buses into one numbered list that continues after the page map (`first` is the next free number), focused window first.
 * Chromium windows are left out when a page map exists: the page map is the web source of truth. Returns the text and fills the registry.
 */
export function mergeLook(agentId: string, windows: A11yWindow[], o: LookOpts): string {
  const r = reg(agentId)
  r.look++
  r.entries = new Map()
  r.windows = []
  if (o.noTree) return `Look #${r.look}\n${o.text ? NO_A11Y_TEXT : NO_A11Y}`
  const useful = windows.filter((w) => !(o.hasPageMap && w.user === 'screen') && (w.user === 'bot' || w.active || !o.hasPageMap))
  const ordered = [...useful.filter((w) => w.active), ...useful.filter((w) => !w.active)]
  const lines: string[] = []
  let n = o.first
  // Token budget (tree mode): the focused window may take 5/8 of it, each other window 3/16, and the whole text never passes it.
  const tok = (s: string): number => Math.ceil(s.length / 4) + 1
  let spent = 0
  const wantWin = o.window?.trim().toLowerCase()
  const wantQ = o.query?.trim().toLowerCase()
  for (const w of ordered) {
    if (wantWin && !`${w.title} ${w.app}`.toLowerCase().includes(wantWin)) continue
    const head = `Window ${JSON.stringify(shownName(w.title) || w.app || 'untitled')}${w.active ? ' (focused)' : ''}:`
    const mine = o.budget === undefined ? Infinity : Math.floor(o.budget * (w.active ? 5 / 8 : 3 / 16))
    const nodes = wantQ ? w.nodes.filter((a) => `${a.role} ${a.name} ${a.value}`.toLowerCase().includes(wantQ)) : w.nodes
    if (wantQ && !nodes.length) continue
    r.windows.push(w)
    if (o.text && !w.nodes.length) { lines.push(`${head} ${NOT_SEEN_TEXT}`); continue } // never an empty entry for a window the model cannot read
    lines.push(head)
    let used = tok(head)
    spent += used
    let shown = 0
    for (const a of nodes) {
      if (n - o.first >= MAX_NODES) break
      const line = renderNode(n, a)
      if (o.budget !== undefined && (used + tok(line) > mine || spent + tok(line) > o.budget)) break
      r.entries.set(n, { n, user: w.user, id: a.id, role: a.role, name: a.name, shown: shownName(a.name), rect: a.rect, states: a.states, actions: a.actions, look: r.look })
      lines.push(line)
      used += tok(line)
      spent += tok(line)
      n++
      shown++
    }
    if (nodes.length > shown && o.budget !== undefined) lines.push(`...${nodes.length - shown} more in ${JSON.stringify(shownName(w.title) || w.app || 'untitled')} (call look with window= or query=)`)
  }
  // A focused window the box has no tree for (xterm and some Java or SDL apps): said once, and recorded as not seen.
  const t = o.activeTitle?.trim()
  const covered = !t || ordered.some((w) => w.title && (t.includes(w.title) || w.title.includes(t)))
  if (t && !covered && !o.hasPageMap && !wantWin && !wantQ) {
    r.windows.push({ id: 'x', app: '', title: t, active: true, a11y: false, rect: null, nodes: [], user: 'bot' })
    lines.push(`Window ${JSON.stringify(shownName(t))} (focused): ${o.text ? NOT_SEEN_TEXT : NOT_SEEN}`)
  }
  return lines.length ? `Look #${r.look}\n${lines.join('\n')}` : ''
}

// ---- asking the box ----

export type HelperResult =
  | { kind: 'ok'; json: unknown; output: string }
  | { kind: 'missing' } // an image without box-a11y or its packages
  | { kind: 'exit'; code: number | null; json?: unknown; output: string }

const MISSING = /not found|no such file|executable file|no-atspi/i

/** One helper call as the right user. The text for set_text goes on stdin only. */
export async function helperCall(sb: Pick<Sandbox, 'execArgv'>, agentId: string, as: A11yUser, argv: string[], o: { input?: string; timeoutSec?: number; signal?: AbortSignal } = {}): Promise<HelperResult> {
  if (!sb.execArgv) return { kind: 'missing' }
  const opts: ExecArgvOpts = { as: as === 'screen' ? 'screen' : 'bot', timeoutSec: o.timeoutSec ?? 12, ...(o.input !== undefined ? { input: o.input } : {}), signal: o.signal }
  let r: Awaited<ReturnType<NonNullable<Sandbox['execArgv']>>>
  try { r = await sb.execArgv(agentId, argv, opts) } catch (e) { if (o.signal?.aborted) throw e; return { kind: 'exit', code: null, output: '' } }
  const json = jsonOf(r.output)
  if (r.exitCode === 127 || r.exitCode === 6 || (r.exitCode !== 0 && MISSING.test(r.output))) return { kind: 'missing' }
  if (r.exitCode === 0 && json !== undefined) return { kind: 'ok', json, output: r.output }
  return { kind: 'exit', code: r.exitCode, json, output: r.output }
}

/** Read both buses and merge with the page map. '' when nothing native is open or the box has no accessibility; registry always refreshed. */
export async function nativeLook(sb: Pick<Sandbox, 'execArgv' | 'isolated'>, agentId: string, o: LookOpts & { signal?: AbortSignal }): Promise<string> {
  const r = reg(agentId)
  if (!sb.execArgv) { r.entries = new Map(); r.windows = []; return '' }
  // Two buses need two users: a box without the user split has one shared screen and no isolation, so it gets no tree.
  if (r.noHelper || (sb.isolated && !(await sb.isolated(agentId)))) return mergeLook(agentId, [], { ...o, noTree: true })
  const [bot, screen] = await Promise.all((['bot', 'screen'] as const).map((u) => helperCall(sb, agentId, u, SNAPSHOT_ARGS, { timeoutSec: 10, signal: o.signal })))
  if (bot.kind === 'missing') { r.noHelper = true; return mergeLook(agentId, [], { ...o, noTree: true }) }
  const windows: A11yWindow[] = []
  for (const [h, u] of [[bot, 'bot'], [screen, 'screen']] as const) {
    if (h.kind !== 'ok') continue
    const p = parseSnapshot(h.output, u)
    if (p) windows.push(...p.windows)
  }
  return mergeLook(agentId, windows, o)
}
