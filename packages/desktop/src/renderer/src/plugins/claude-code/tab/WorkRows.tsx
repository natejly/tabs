// Row anatomy (icon cell, one muted line, hover-only time, expandable body), the live row and the subagent card follow
// The work log, drawn with Boathouse's tokens and icons. See THIRD_PARTY_NOTICES.md.
import { pendingSummary } from './labels'
import { subagentModel } from './subagentModel'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../../../components/icons'
import { Button, useNow } from '../../../ui'
import { useApp } from '../../../context'
import { capped, visible } from './clean'
import { PlainMarkdown } from './PlainMarkdown'
import { DiffOpen } from './diffNav'
import { LiveOutput } from './liveOutputCtx'
import { RowSession, ToolThumb, ToolThumbs } from './ToolThumbs'
import { buildGroups, duration, mid, stripAnsi, toolTitle, type Approval, type Changes, type Item, type Tone, type Work } from './timeline'
import { Collapse } from '../../../components/entries/Collapse'
import './timeline.css'
import { clock } from '../../../lib/timeFormat'
import { t, localeTag } from '../../../../../shared/i18n'
import { useFileChipDrag } from '../../../lib/chipDrag'

const ICON: Record<Tone, IconName> = { command: 'terminal', edit: 'edit', read: 'file', search: 'search', web: 'globe', tool: 'tool', agent: 'asterisk', thought: 'brain' }
const MAX_STRIP = 6
const time = (at: number): string => (at ? clock(at, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '')

/** The shared line: 20px icon cell, one truncated label, trailing slot. A failure tints the icon and adds a small x. */
function Line({ icon, failed, shimmer, label, verb, target, range, trailing, at, took, tip }: { icon: IconName; failed?: boolean; /** The running step of the main agent: the Bot chat's shimmer. */ shimmer?: boolean; label: ReactNode; /** Verb and target drawn apart: the target in monospace. */ verb?: string; target?: string; range?: string; trailing?: ReactNode; at?: number; /** How long the call took, always shown at the right; the clock time shows on hover. */ took?: string; tip?: string }) {
  return (
    <>
      <span className={`tl-ico${failed ? ' bad' : ''}`}><Icon name={icon} size={14} /></span>
      <span className={`tl-label${shimmer ? ' shimmer' : ''}`} title={tip}>{verb && target ? <><span className="tl-verb">{verb}</span> <span className="tl-target">{visible(target)}</span>{range ? <span className="tl-range"> {range}</span> : null}</> : label}</span>
      {trailing}
      {took ? <span className="tl-took tnum">{took}</span> : null}
      {at ? <span className="tl-time tnum">{time(at)}</span> : null}
      {failed && <span className="tl-x" aria-label={t('failed')}><Icon name="x" size={10} /></span>}
    </>
  )
}
const Chev = ({ open }: { open: boolean }) => <span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>

/** "+12 -4" in the diff colours; nothing when the run changed no lines. */
const Counts = ({ add, del }: { add?: number; del?: number }) => (add || del ? <span className="tl-counts tnum"><span className="tl-add">+{add ?? 0}</span> <span className="tl-del">-{del ?? 0}</span></span> : null)

const kv = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 1))

function Diff({ lines }: { lines: NonNullable<Work['diff']> }) {
  return (
    <div className="tl-diff" role="group" aria-label={t('Change')}>
      {lines.map((l, i) => <div key={i} className={`tl-dl ${l.kind}`}><span className="tl-dm">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ''}</span><span>{visible(l.text) || ' '}</span></div>)}
    </div>
  )
}

/** The expanded body of one entry. */
function Body({ w }: { w: Work }) {
  const openDiff = useContext(DiffOpen)
  const streamed = useContext(LiveOutput)[w.id]
  const running = w.status === 'running' && streamed ? stripAnsi(streamed).trimEnd() : ''
  const tail = useRef<HTMLPreElement>(null)
  useEffect(() => { const el = tail.current; if (el) el.scrollTop = el.scrollHeight }, [running])
  const out = w.output?.trim()
  const output = out ? <>{w.cut !== undefined && <div className="tl-cut" data-testid="tl-cut">{t('{v0}Tabs keeps only the end of a command\'s output; the rest is not stored.', { v0: w.cut > 0 ? `\u2026 ${w.cut.toLocaleString(localeTag())} earlier ${w.cut === 1 ? 'line' : 'lines'} hidden. ` : '\u2026 Output cut. ' })}</div>}<pre className="tl-out" tabIndex={0}>{visible(capped(out, 8000))}</pre></> : null
  if (w.tone === 'thought') return <div className="tl-body tl-md"><PlainMarkdown text={visible(capped(w.text ?? '', 8000))} /></div>
  if (w.tone === 'command') {
    return (
      <div className="tl-body">
        <pre className="tl-mono tl-cmd" tabIndex={0}><span className="tl-prompt">$ </span>{visible(w.command ?? '')}</pre>
        {running ? <pre ref={tail} className="tl-out" data-testid="tl-live-out" tabIndex={0}>{visible(running)}</pre> : output}
        {w.status === 'error' && <div className="tl-exit">{w.exit !== undefined ? `Exit code ${w.exit}` : t('Failed')}</div>}
      </div>
    )
  }
  if (w.tone === 'edit') {
    return (
      <div className="tl-body">
        <div className="tl-filehead"><DragFile file={w.file} className="tl-mono tl-path">{visible(w.file ?? '')}</DragFile>{w.add !== undefined && <span className="tl-add tnum">+{w.add}</span>}{w.del !== undefined && <span className="tl-del tnum">-{w.del}</span>}{openDiff && w.file && w.status === 'ok' && <Button variant="ghost" size="sm" icon="filediff" aria-label={t('Open in the Diff view')} tip="Open in Diff" data-testid="tl-edit-diff" onClick={() => openDiff(w.file!, w.seq)} />}</div>
        {w.diff && w.status !== 'error' ? <Diff lines={w.diff} /> : null}
        {w.status === 'error' ? output : null}
      </div>
    )
  }
  if (w.tone === 'read') return <div className="tl-body">{w.paths?.map((p) => <DragFile key={p} file={p} as="div" className="tl-mono tl-path"><span className="tl-base">{visible(p.replace(/\/+$/, '').split('/').pop() || p)}</span>{w.range ? ` \u00b7 ${w.range}` : ''}<div>{visible(p)}</div></DragFile>)}{output}</div>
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
/** A subagent's words or final result, as markdown (the same renderer as the main replies). */
export function SubagentReply({ text, testid }: { text: string; testid?: string }) {
  return <div className="tl-md tl-reply" data-testid={testid}><PlainMarkdown text={visible(capped(text, 20_000))} /></div>
}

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
  if (w.reply && w.text?.trim()) return <div className={`tl-entry ${w.status}`} data-testid="tl-reply"><SubagentReply text={w.text} /></div>
  return (
    <div className={`tl-entry ${w.status}`}>
      {can
        ? <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Line icon={ICON[w.tone]} failed={failed} label={label} {...lp} trailing={counts} at={w.at} tip={tip} /><Chev open={open} /></Button>
        : <div className="tl-row static"><Line icon={ICON[w.tone]} failed={failed} label={label} {...lp} trailing={counts} at={w.at} tip={tip} /></div>}
      {w.notes?.map((n, i) => <div key={i} className="tl-note truncate" title={n}>{visible(n)}</div>)}
      <ToolThumbs sessionId={sid} images={w.images} path={w.paths?.[0]} />
      {can && <Collapse open={open} lazy><Body w={w} /></Collapse>}
    </div>
  )
}

/** "Ran 3 commands and read 5 files": the whole run behind one line; no chevron on the header. */
export function GroupRow({ label, works, failed, tone, add, del }: { label: string; works: Work[]; failed: boolean; tone: Tone; /** Lines the run's edits added and removed (Claude Code's "Edited 3 files +12 -4"). */ add?: number; del?: number }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="tl-group">
      <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)} aria-label={failed ? `${label}, tool call failed` : label}>
        <Line icon={tone === 'tool' ? 'tool' : ICON[tone]} failed={failed} label={label} trailing={<Counts add={add} del={del} />} at={works.at(-1)?.at} />
      </Button>
      {!open && <GroupThumbs works={works} />}
      <Collapse open={open} lazy><div className="tl-list" role="region" aria-label={t('Tool calls')}>{works.map((w) => <WorkRow key={w.seq} w={w} />)}</div></Collapse>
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
    <div className="tl-imgs compact" role="group" aria-label={t('Pictures the tools returned')}>
      {shown.map(({ a, path }) => <ToolThumb key={a.id} sessionId={sid} a={a} path={path} />)}
      {pics.length > shown.length && <Button variant="ghost" size="sm" className="tl-more" onClick={() => setAll(true)}>+{pics.length - shown.length}</Button>}
    </div>
  )
}

/** While a turn runs: only the latest entry; click for the run so far. A thought in progress shows above it. */
/** `still`: tool calls are hidden (Settings), so the row is only the activity line, with no list to open. */
export function LiveRow({ latest, works, thought, still, paused, since }: { latest: Work; works: Work[]; thought?: string; still?: boolean; /** An approval or question waits: the card is the focus, so the shimmer rests (as in Bot chat). */ paused?: boolean; /** When the turn began: a quiet clock at the right (Claude Code's spinner time). */ since?: number }) {
  const [open, setOpen] = useState(false)
  const now = useNow(1000, !!since && !paused)
  const elapsed = since && now - since >= 1000 ? <span className="tl-elapsed tnum" data-testid="tl-elapsed" aria-label={`Working for ${duration(now - since)}`}>{duration(now - since)}</span> : null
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
      {still ? <div className="tl-row" role="status"><Line icon={ICON[latest.tone]} shimmer={shimmer} label={visible(label)} trailing={elapsed} /></div> : <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Line icon={ICON[latest.tone]} shimmer={shimmer} label={visible(label)} trailing={elapsed} />
        <Chev open={open} />
      </Button>}
      {!still && <Collapse open={open} lazy><div className="tl-list" role="region" aria-label={t('Tool calls')}>{works.map((w) => <WorkRow key={w.seq} w={w} />)}</div></Collapse>}
    </div>
  )
}

/** "Worked for 22s": a settled turn's work and chatter behind one line. */
export function FoldRow({ label, calls, reveal, children }: { /** The find bar's match is inside: open. */ reveal?: boolean; label: string; /** Tool calls inside: "Worked for 22s · 8 tool calls". */ calls?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (reveal) setOpen(true) }, [reveal])
  return (
    <div className="tl-fold">
      <Button variant="ghost" className="tl-foldbtn" aria-expanded={open} onClick={() => setOpen((v) => !v)}><span>{label}</span>{calls ? <span className="tl-foldmeta">{`\u00b7 ${calls} ${calls === 1 ? 'tool call' : 'tool calls'}`}</span> : null}<span className={`tl-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span></Button>
      <Collapse open={open} lazy><div className="tl-foldbody">{children}</div></Collapse>
    </div>
  )
}

const LIST_MAX = 5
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
export function AgentAvatar({ w, engine }: { w: Work; engine?: string }) {
  const seenRunning = useRef(w.status === 'running')
  if (w.status === 'running') seenRunning.current = true
  const pop = seenRunning.current && w.status === 'ok'
  const [icon, tone] = w.status === 'ok' ? ['check', 'done'] : w.status === 'error' ? ['x', 'failed'] : w.status === 'stopped' ? ['stop', 'stopped'] : [engine === 'codex' || engine === 'cursor-cli' || engine === 'grok' ? 'terminal' : 'asterisk', 'working'] as const
  return <span className={`tl-avatar ${tone}${pop ? ' pop' : ''}`} data-state={w.status} title={STATUS[w.status]}><Icon name={icon as IconName} size={w.status === 'ok' || w.status === 'error' ? 13 : 14} /></span>
}

/** A subagent as a compact card; what it did opens inline beneath it (there is no child-thread pane here). */
export function AgentCard({ w, children, live, inGroup, engine, inherited, known, catalog, onOpen }: { /** Opens the subagent as its own tab (the default click, or the other one: Settings > Chat > Opening subagents). */ onOpen?(w: Work): void; known?: readonly string[]; catalog?: readonly { id: string; label: string }[]; /** The main session's model: what a subagent that names none runs on. */ inherited?: string; w: Work; children?: (items: Item[]) => ReactNode; live: boolean; /** Codex's subagents wear the terminal glyph, not Claude's spark. */ engine?: string; /** A row of a subagent group: the status is spelled out on the right (nothing for a finished one). */ inGroup?: boolean }) {
  const [open, setOpen] = useState(false)
  const { settings } = useApp()
  const toTab = settings.subagentClick !== 'main'
  const click = (alt: boolean) => { if (onOpen && toTab !== alt) onOpen(w); else setOpen((v) => !v) } // ⌘/Ctrl-click or middle-click: the other way
  const running = w.status === 'running' // a launched background agent runs on after the turn: timeline already marks the cut-off ones stopped
  const now = useNow(1000, running)
  const end = w.end ?? (running ? now : undefined)
  const kids = w.children ?? []
  const steps = kids.filter((k) => k.tone !== 'thought').length
  const took = end !== undefined && w.at ? duration(end - w.at) : undefined
  const reason = w.output?.split('\n').find((l) => l.trim())?.trim().slice(0, 80)
  const sub = w.status === 'running' ? (kids.findLast((k) => k.tone !== 'thought')?.label ?? 'Working') : w.status === 'error' ? `Failed${reason ? `: ${reason}` : ''}` : [w.status === 'ok' ? 'Done' : 'Stopped', steps ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : '', took].filter(Boolean).join(' \u00b7 ')
  return (
    <div className="tl-agent" data-testid="tl-agent" data-agent-id={w.id} {...(w.status === 'running' ? { 'data-agent-running': '' } : {})}>
      <Button variant="ghost" className="tl-agent-head" aria-expanded={open} onClick={(e) => click(e.metaKey || e.ctrlKey)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); click(true) } }} disabled={!onOpen && !kids.length && !w.detail}>
        <AgentAvatar w={w} engine={engine} />
        <span className="tl-agent-main"><span className="tl-agent-line"><span className="tl-agent-title truncate">{visible(w.label)}</span><SubagentModel w={w} inherited={inherited} engine={engine} known={known} catalog={catalog} /></span><span className={`tl-agent-sub truncate${w.status === 'error' ? ' bad' : ''}`}>{visible(sub)}{w.status === 'running' && kids.length ? ` \u00b7 ${kids.length} ${kids.length === 1 ? 'step' : 'steps'}` : ''}</span></span>
        {w.status === 'running' && took ? <span className="tl-agent-time tnum">{took}</span> : null}
        <Chev open={open} />
      </Button>
      <Collapse open={open} lazy><div className="tl-agent-body">{children?.(buildGroups(kids))}{w.output?.trim() && w.status !== 'running' && w.status !== 'error' && <SubagentReply text={w.output} testid="tl-agent-result" />}</div></Collapse>
    </div>
  )
}

/** Subagents launched side by side as one card: stacked avatars, "N subagents", the counts, a live clock and a chevron; a row per child inside. */
export function AgentGroup({ g, children, live, engine, inherited, known, catalog, onOpen }: { onOpen?(w: Work): void; inherited?: string; known?: readonly string[]; catalog?: readonly { id: string; label: string }[]; g: Extract<Item, { kind: 'agents' }>; children?: (items: Item[]) => ReactNode; live: boolean; engine?: string }) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false) // Show more / Show less on a long list of subagents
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
      <Collapse open={open} lazy><div className="tl-agent-list">{(all ? g.agents : g.agents.slice(0, LIST_MAX)).map((a) => <AgentCard key={a.seq} w={a} live={live} inGroup engine={engine} inherited={inherited} known={known} catalog={catalog} onOpen={onOpen} children={children} />)}{g.agents.length > LIST_MAX && <Button variant="ghost" size="sm" className="tl-more" data-testid="tl-agents-more" onClick={() => setAll((v) => !v)}>{all ? t('Show less') : `Show ${g.agents.length - LIST_MAX} more`}</Button>}</div></Collapse>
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
        <span className="tl-approval-wait">{t('Waiting for approval')}</span>
      </div>
    </div>
  )
}

/** A path under the session folder, relative to it; anything else whole. */
export const relPath = (p: string, root?: string): string => { const r = root?.replace(/\/+$/, ''); return r && p.startsWith(`${r}/`) ? p.slice(r.length + 1) : p }

/** One file of a Changes card: name, its folder muted, the counts; it opens to the turn's edits of that file. */
/** A file name in a tool row: draggable out of the chat as the file itself (local session) or as its path (chat chip rule, lib/chipDrag.ts). */
function DragFile({ file, as: Tag = 'span', className, title, children }: { file?: string; as?: 'span' | 'div'; className?: string; title?: string; children: ReactNode }) {
  return <Tag className={className} title={title} {...useFileChipDrag(file)}>{children}</Tag>
}

function FileChangeRow({ f, root, seq }: { f: Changes['files'][number]; root?: string; seq: number }) {
  const [open, setOpen] = useState(false)
  const openDiff = useContext(DiffOpen)
  const rel = relPath(f.file, root)
  const name = rel.replace(/\/+$/, '').split('/').pop() || rel
  const dir = rel.slice(0, rel.length - name.length).replace(/\/$/, '')
  const can = f.diff.length > 0
  const line = <><span className="tl-ico"><Icon name="edit" size={14} /></span><DragFile file={f.file} className="tl-label" title={visible(f.file)}><span className="tl-target">{visible(mid(name))}</span>{dir ? <span className="tl-dir"> {visible(dir)}</span> : null}</DragFile><Counts add={f.add} del={f.del} /></>
  return (
    <div className="tl-entry">
      {can ? <Button variant="ghost" className="tl-row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{line}<Chev open={open} /></Button> : <div className="tl-row static">{line}</div>}
      {openDiff && <Button variant="ghost" size="sm" icon="filediff" aria-label={`Open ${rel} in the Diff view`} tip="Open in Diff" data-testid="tl-file-diff" onClick={() => openDiff(f.file, seq)} />}
      {can && <Collapse open={open} lazy><div className="tl-body"><Diff lines={f.diff} /></div></Collapse>}
    </div>
  )
}

/** What a finished turn changed, under its last words (Claude Code's Changes card): "3 files changed +12 -4", a row per file, and Open diff for the whole tree. */
export function ChangesCard({ c, root, onDiff, seq }: { seq: number; c: Changes; /** The session folder: paths show relative to it. */ root?: string; /** Opens the session's Diff view; absent when there is none (not a git folder). */ onDiff?(): void }) {
  const [open, setOpen] = useState(false)
  const n = c.files.length
  const label = `${n} ${n === 1 ? 'file' : 'files'} changed`
  return (
    <div className="tl-changes" data-testid="tl-changes">
      <div className="tl-changes-head">
        <Button variant="ghost" className="tl-row" aria-expanded={open} aria-label={`${label}, ${c.add} lines added, ${c.del} removed`} onClick={() => setOpen((v) => !v)}>
          <Line icon="filediff" label={label} trailing={<Counts add={c.add} del={c.del} />} />
          <Chev open={open} />
        </Button>
        {onDiff && <Button variant="ghost" size="sm" className="tl-changes-open" data-testid="tl-open-diff" onClick={onDiff}>{t('Open diff')}</Button>}
      </div>
      <Collapse open={open} lazy><div className="tl-list tl-changes-list" role="region" aria-label={t('Changed files')}>{c.files.map((f) => <FileChangeRow key={f.file} f={f} root={root} seq={seq} />)}</div></Collapse>
    </div>
  )
}
