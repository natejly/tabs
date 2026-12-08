// Row anatomy (icon cell, one muted line, hover-only time, expandable body), the live row and the subagent card follow
// T3 Code's work log (MIT, Copyright (c) 2026 T3 Tools Inc.), drawn here with Boathouse's tokens and icons.
import { pendingSummary } from './labels'
import { subagentModel } from './subagentModel'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../../../components/icons'
import { Button, useNow } from '../../../ui'
import { capped, visible } from './clean'
import { PlainMarkdown } from './PlainMarkdown'
import { RowSession, ToolThumb, ToolThumbs } from './ToolThumbs'
import { buildGroups, duration, toolTitle, type Approval, type Item, type Tone, type Work } from './timeline'
import './timeline.css'

const ICON: Record<Tone, IconName> = { command: 'terminal', edit: 'edit', read: 'file', search: 'search', web: 'globe', tool: 'tool', agent: 'asterisk', thought: 'brain' }
const MAX_STRIP = 6
const time = (at: number): string => (at ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '')

/** The shared line: 20px icon cell, one truncated label, trailing slot. A failure tints the icon and adds a small x. */
function Line({ icon, failed, shimmer, label, verb, target, range, trailing, at, took, tip }: { icon: IconName; failed?: boolean; /** The running step of the main agent: the Bot chat's shimmer. */ shimmer?: boolean; label: ReactNode; /** Verb and target drawn apart: the target in monospace. */ verb?: string; target?: string; range?: string; trailing?: ReactNode; at?: number; /** How long the call took, always shown at the right; the clock time shows on hover. */ took?: string; tip?: string }) {
  return (
    <>
      <span className={`tl-ico${failed ? ' bad' : ''}`}><Icon name={icon} size={14} /></span>
      <span className={`tl-label${shimmer ? ' shimmer' : ''}`} title={tip}>{verb && target ? <><span className="tl-verb">{verb}</span> <span className="tl-target">{visible(target)}</span>{range ? <span className="tl-range"> {range}</span> : null}</> : label}</span>
      {trailing}
      {took ? <span className="tl-took tnum">{took}</span> : null}
      {at ? <span className="tl-time tnum">{time(at)}</span> : null}
      {failed && <span className="tl-x" aria-label="failed"><Icon name="x" size={10} /></span>}
    </>
  )
}
const Chev = ({ open }: { open: boolean }) => <span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>

const kv = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 1))

function Diff({ w }: { w: Work }) {
  return (
    <div className="tl-diff" role="group" aria-label="Change">
      {w.diff!.map((l, i) => <div key={i} className={`tl-dl ${l.kind}`}><span className="tl-dm">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ''}</span><span>{visible(l.text) || ' '}</span></div>)}
    </div>
  )
}

/** The expanded body of one entry. */
function Body({ w }: { w: Work }) {
  const out = w.output?.trim()
  const output = out ? <>{w.cut !== undefined && <div className="tl-cut" data-testid="tl-cut">{w.cut > 0 ? `\u2026 ${w.cut.toLocaleString('en-US')} earlier ${w.cut === 1 ? 'line' : 'lines'} hidden. ` : '\u2026 Output cut. '}Tabs keeps only the end of a command's output; the rest is not stored.</div>}<pre className="tl-out" tabIndex={0}>{visible(capped(out, 8000))}</pre></> : null
  if (w.tone === 'thought') return <div className="tl-body tl-md"><PlainMarkdown text={visible(capped(w.text ?? '', 8000))} /></div>
  if (w.tone === 'command') {
    return (
      <div className="tl-body">
        <pre className="tl-mono tl-cmd" tabIndex={0}><span className="tl-prompt">$ </span>{visible(w.command ?? '')}</pre>
        {output}
        {w.status === 'error' && <div className="tl-exit">{w.exit !== undefined ? `Exit code ${w.exit}` : 'Failed'}</div>}
      </div>
    )
  }
  if (w.tone === 'edit') {
    return (
      <div className="tl-body">
        <div className="tl-filehead"><span className="tl-mono tl-path">{visible(w.file ?? '')}</span>{w.add !== undefined && <span className="tl-add tnum">+{w.add}</span>}{w.del !== undefined && <span className="tl-del tnum">-{w.del}</span>}</div>
        {w.diff && w.status !== 'error' ? <Diff w={w} /> : null}
        {w.status === 'error' ? output : null}
      </div>
    )
  }
  if (w.tone === 'read') return <div className="tl-body">{w.paths?.map((p) => <div key={p} className="tl-mono tl-path"><span className="tl-base">{visible(p.replace(/\/+$/, '').split('/').pop() || p)}</span>{w.range ? ` \u00b7 ${w.range}` : ''}<div>{visible(p)}</div></div>)}{output}</div>
  const entries = Object.entries(w.input ?? {})
  return (
    <div className="tl-body">
      {entries.length > 0 && <dl className="tl-kv">{entries.slice(0, 12).map(([k, v]) => <div key={k}><dt>{visible(k)}</dt><dd className="tl-mono">{visible(capped(kv(v), 1500))}</dd></div>)}</dl>}
      {output}
    </div>
  )
}

const expandable = (w: Work): boolean =>
  w.tone === 'thought' ? !!w.text : w.tone === 'command' ? !!w.command : w.tone === 'edit' ? !!w.file : w.tone === 'read' ? !!w.paths?.length || (w.status === 'error' && !!w.output) : !!(w.output?.trim() || (w.input && Object.keys(w.input).length))

/** One entry: a single collapsed line that opens to its body, in a group or alone. */
export function WorkRow({ w }: { w: Work }) {
  const [open, setOpen] = useState(false)
  const sid = useContext(RowSession)
  const can = expandable(w)
  const failed = w.status === 'error'
  const label = w.tone === 'thought' ? (open ? (w.status === 'running' ? 'Thinking' : 'Thought') : w.label) : visible(w.label)
  const counts = w.tone === 'edit' && w.add !== undefined ? <span className="tl-counts tnum"><span className="tl-add">+{w.add}</span> <span className="tl-del">-{w.del}</span></span> : null
  const took = w.end !== undefined && w.at && w.end - w.at >= 1000 ? duration(w.end - w.at) : undefined
  const lp = { verb: w.verb, target: w.target, range: w.range, took }
  const tip = [w.file ?? w.paths?.[0], ...(w.audit ?? [])].filter(Boolean).map((x) => visible(x!)).join('\n') || undefined // the whole path (a long name is cut in the middle) and the auto-approval audit
  return (
    <div className={`tl-entry ${w.status}`}>
      {can
        ? <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Line icon={ICON[w.tone]} failed={failed} label={label} {...lp} trailing={counts} at={w.at} tip={tip} /><Chev open={open} /></Button>
        : <div className="tl-row static"><Line icon={ICON[w.tone]} failed={failed} label={label} {...lp} trailing={counts} at={w.at} tip={tip} /></div>}
      {w.notes?.map((n, i) => <div key={i} className="tl-note truncate" title={n}>{visible(n)}</div>)}
      <ToolThumbs sessionId={sid} images={w.images} path={w.paths?.[0]} />
      {open && can && <Body w={w} />}
    </div>
  )
}

/** "Ran 3 commands and read 5 files": the whole run behind one line; no chevron on the header, as in T3. */
export function GroupRow({ label, works, failed, tone }: { label: string; works: Work[]; failed: boolean; tone: Tone }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="tl-group">
      <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)} aria-label={failed ? `${label}, tool call failed` : label}>
        <Line icon={tone === 'tool' ? 'tool' : ICON[tone]} failed={failed} label={label} at={works.at(-1)?.at} />
      </Button>
      {!open && <GroupThumbs works={works} />}
      {open && <div className="tl-list" role="region" aria-label="Tool calls">{works.map((w) => <WorkRow key={w.seq} w={w} />)}</div>}
    </div>
  )
}

/** Pictures from the group's calls stay in view while it is folded. */
function GroupThumbs({ works }: { works: Work[] }) {
  const sid = useContext(RowSession)
  const [all, setAll] = useState(false)
  const pics = works.flatMap((w) => (w.images ?? []).map((a) => ({ a, path: w.paths?.[0] })))
  if (!sid || !pics.length) return null
  const shown = all ? pics : pics.slice(0, MAX_STRIP)
  return (
    <div className="tl-imgs compact" role="group" aria-label="Pictures the tools returned">
      {shown.map(({ a, path }) => <ToolThumb key={a.id} sessionId={sid} a={a} path={path} />)}
      {pics.length > shown.length && <Button variant="ghost" size="sm" className="tl-more" onClick={() => setAll(true)}>+{pics.length - shown.length}</Button>}
    </div>
  )
}

/** While a turn runs: only the latest entry; click for the run so far. A thought in progress shows above it. */
/** `still`: tool calls are hidden (Settings), so the row is only the activity line, with no list to open. */
export function LiveRow({ latest, works, thought, still, paused }: { latest: Work; works: Work[]; thought?: string; still?: boolean; /** An approval or question waits: the card is the focus, so the shimmer rests (as in Bot chat). */ paused?: boolean }) {
  const [open, setOpen] = useState(false)
  const label = latest.tone === 'thought' ? 'Thinking' : latest.label
  const running = latest.status === 'running' && !paused
  const [armed, setArmed] = useState<string | null>(null)
  useEffect(() => { // a call under 150ms never flashes the shimmer; it stops the instant the result lands (derived below, no wait)
    setArmed(null)
    if (!running) return
    const t = setTimeout(() => setArmed(latest.id), 150)
    return () => clearTimeout(t)
  }, [running, latest.id])
  const shimmer = running && armed === latest.id
  return (
    <div className="tl-group tl-live" data-testid="tl-live">
      {thought && <div className="tl-thought-preview truncate">{thought.replace(/[*_`#>~]+/g, '').replace(/\s+/g, ' ').trim()}</div>}
      {still ? <div className="tl-row" role="status"><Line icon={ICON[latest.tone]} shimmer={shimmer} label={visible(label)} /></div> : <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Line icon={ICON[latest.tone]} shimmer={shimmer} label={visible(label)} />
        <Chev open={open} />
      </Button>}
      {open && !still && <div className="tl-list" role="region" aria-label="Tool calls">{works.map((w) => <WorkRow key={w.seq} w={w} />)}</div>}
    </div>
  )
}

/** "Worked for 22s": a settled turn's work and chatter behind one line. */
export function FoldRow({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="tl-fold">
      <Button variant="ghost" className="tl-foldbtn" aria-expanded={open} onClick={() => setOpen((v) => !v)}><span>{label}</span><span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span></Button>
      {open && <div className="tl-foldbody">{children}</div>}
    </div>
  )
}

const STATUS: Record<Work['status'], string> = { running: 'Running', ok: 'Completed', error: 'Failed', stopped: 'Stopped' }

/** The model a subagent runs on, as a small muted label with its maker's logo (the composer chip's idiom). A guess is marked: the Agent call's own `model` until the first message, the main session's when nothing says. */
export function SubagentModel({ w, inherited, engine, known, catalog }: { w: Work; inherited?: string; engine?: string; known?: readonly string[]; catalog?: readonly { id: string; label: string }[] }) {
  const m = subagentModel({ reported: w.model, input: w.input?.model, inherited, known, catalog })
  if (!m) return null
  const note = m.source === 'inherited' ? ' (inherited)' : ''
  return (
    <span className={`tl-agent-model src-${m.source}${m.approx ? ' approx' : ''}`} data-testid="tl-agent-model" data-source={m.source} title={`Runs on ${m.label}${m.source === 'inherited' ? ', the main session\u2019s model' : m.source === 'input' ? (m.approx ? ' (set on the call; the version is confirmed by its first message)' : ' (set on the call)') : ''}`}>
      <ProviderLogo model={m.id} engine={engine ?? 'claude-code'} size={11} />
      <span className="truncate">{m.label}{note}</span>
    </span>
  )
}

/** The subagent's avatar: its mark while it works, a green check when done, a red cross when it failed, a stop glyph when it was cut off. The check pops once, only when the finish is seen live (a settled transcript opening does not replay it). */
function AgentAvatar({ w, engine }: { w: Work; engine?: string }) {
  const seenRunning = useRef(w.status === 'running')
  if (w.status === 'running') seenRunning.current = true
  const pop = seenRunning.current && w.status === 'ok'
  const [icon, tone] = w.status === 'ok' ? ['check', 'done'] : w.status === 'error' ? ['x', 'failed'] : w.status === 'stopped' ? ['stop', 'stopped'] : [engine === 'codex' || engine === 'cursor-cli' || engine === 'grok' ? 'terminal' : 'asterisk', 'working'] as const
  return <span className={`tl-avatar ${tone}${pop ? ' pop' : ''}`} data-state={w.status} title={STATUS[w.status]}><Icon name={icon as IconName} size={w.status === 'ok' || w.status === 'error' ? 13 : 14} /></span>
}

/** A subagent as a compact card; what it did opens inline beneath it (there is no child-thread pane here). */
export function AgentCard({ w, children, live, inGroup, engine, inherited, known, catalog }: { known?: readonly string[]; catalog?: readonly { id: string; label: string }[]; /** The main session's model: what a subagent that names none runs on. */ inherited?: string; w: Work; children?: (items: Item[]) => ReactNode; live: boolean; /** Codex's subagents wear the terminal glyph, not Claude's spark. */ engine?: string; /** A row of a subagent group: the status is spelled out on the right (nothing for a finished one). */ inGroup?: boolean }) {
  const [open, setOpen] = useState(false)
  const running = w.status === 'running' // a launched background agent runs on after the turn: timeline already marks the cut-off ones stopped
  const now = useNow(1000, running)
  const end = w.end ?? (running ? now : undefined)
  const kids = w.children ?? []
  const steps = kids.filter((k) => k.tone !== 'thought').length
  const took = end !== undefined && w.at ? duration(end - w.at) : undefined
  const reason = w.output?.split('\n').find((l) => l.trim())?.trim().slice(0, 80)
  const sub = w.status === 'running' ? (kids.findLast((k) => k.tone !== 'thought')?.label ?? 'Working') : w.status === 'error' ? `Failed${reason ? `: ${reason}` : ''}` : [w.status === 'ok' ? 'Done' : 'Stopped', steps ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : '', took].filter(Boolean).join(' \u00b7 ')
  return (
    <div className="tl-agent" data-testid="tl-agent" {...(w.status === 'running' ? { 'data-agent-running': '' } : {})}>
      <Button variant="ghost" className="tl-agent-head" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={!kids.length && !w.detail}>
        <AgentAvatar w={w} engine={engine} />
        <span className="tl-agent-main"><span className="tl-agent-line"><span className="tl-agent-title truncate">{visible(w.label)}</span><SubagentModel w={w} inherited={inherited} engine={engine} known={known} catalog={catalog} /></span><span className={`tl-agent-sub truncate${w.status === 'error' ? ' bad' : ''}`}>{visible(sub)}{w.status === 'running' && kids.length ? ` \u00b7 ${kids.length} ${kids.length === 1 ? 'step' : 'steps'}` : ''}</span></span>
        {w.status === 'running' && took ? <span className="tl-agent-time tnum">{took}</span> : null}
        <Chev open={open} />
      </Button>
      {open && <div className="tl-agent-body">{children?.(buildGroups(kids))}</div>}
    </div>
  )
}

/** Subagents launched side by side as one card (T3's V2SubagentGroup): stacked avatars, "N subagents", the counts, a live clock and a chevron; a row per child inside. */
export function AgentGroup({ g, children, live, engine, inherited, known, catalog }: { inherited?: string; known?: readonly string[]; catalog?: readonly { id: string; label: string }[]; g: Extract<Item, { kind: 'agents' }>; children?: (items: Item[]) => ReactNode; live: boolean; engine?: string }) {
  const [open, setOpen] = useState(false)
  const running = g.active
  const now = useNow(1000, running)
  const end = g.end ?? (running ? now : undefined)
  const shown = g.agents.slice(0, 3)
  const calm = !g.active && !open // a settled, folded card steps back until hovered
  return (
    <div className={`tl-agentgroup${calm ? ' calm' : ''}`} data-testid="tl-agentgroup" {...(g.active ? { 'data-agent-running': '' } : {})}>
      <Button variant="ghost" className="tl-agent-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="tl-avatars">
          {shown.map((a) => <AgentAvatar key={a.id} w={a} engine={engine} />)}
          {g.agents.length > 3 && <span className="tl-avatar more tnum">+{g.agents.length - 3}</span>}
        </span>
        <span className="tl-agent-main"><span className="tl-agent-title truncate">{g.label}</span><span className={`tl-agent-sub truncate${g.active ? ' info' : g.failed ? ' bad' : ' ok'}`} data-testid="tl-group-status">{g.status === 'all done' && <Icon name="check" size={11} />}{g.status}</span></span>
        {end !== undefined ? <span className="tl-agent-time tnum">{duration(end - g.at)}</span> : null}
        <span className={`tl-chev down${open ? ' open' : ''}`}><Icon name="chevronDown" size={14} /></span>
      </Button>
      {open && <div className="tl-agent-list">{g.agents.map((a) => <AgentCard key={a.seq} w={a} live={live} inGroup engine={engine} inherited={inherited} known={known} catalog={catalog} children={children} />)}</div>}
    </div>
  )
}

/** A call waiting on the owner: a short summary in the warning colour (the full payload is on the card below). The Approve and Deny buttons are that card, pinned under the transcript. */
export function ApprovalRow({ a }: { a: Approval }) {
  return (
    <div className="tl-approval" role="status" data-testid="tl-approval">
      <span className="tl-ico warn"><Icon name={a.command ? 'terminal' : 'tool'} size={14} /></span>
      <div className="tl-approval-main">
        {a.command ? <code className="tl-approval-cmd" title={visible(a.command).slice(0, 300)}>{visible(pendingSummary(a.command))}</code> : <span className="tl-approval-title">{visible(toolTitle(a.title))}</span>}
        <span className="tl-approval-wait">Waiting for approval</span>
      </div>
    </div>
  )
}
