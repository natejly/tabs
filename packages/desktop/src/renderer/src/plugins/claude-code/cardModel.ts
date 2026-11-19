import { wholeCommandShown, type CodeCardData, type CodePhase, type CodeWaiting } from '@boathouse/protocol'
import { visible } from './tab/clean'

/** The one vocabulary for a coding task's state: the chat card chip reads this table and nothing else. */
export type Tone = 'ok' | 'warn' | 'bad' | 'info' | undefined
export const PHASE_VOCAB: Record<CodePhase, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'info' },
  needs_you: { label: 'Needs you', tone: 'warn' },
  ready: { label: 'Ready for review', tone: 'ok' },
  no_changes: { label: 'Finished without changes', tone: undefined },
  failed: { label: 'Failed', tone: 'bad' },
  stopped: { label: 'Stopped', tone: undefined },
  done: { label: 'Done', tone: undefined },
}

/** The chip a running session wears: Starting until it reports a step, else the phase word. The chat card and the coding tab both read this. */
export const phaseChip = (phase: CodePhase, step?: string, state?: string): { label: string; tone: Tone } => (phase === 'running' && state === 'idle' ? { label: 'Idle', tone: undefined } : phase === 'running' && (!step || step === 'Starting') ? { label: 'Starting', tone: PHASE_VOCAB.running.tone } : PHASE_VOCAB[phase])

/** Cards stored before `phase` existed: derive it from the process state and the facts they carry. */
export function phaseOfCard(d: Pick<CodeCardData, 'phase' | 'state' | 'live' | 'filesCount' | 'commitsAhead' | 'dirty' | 'pr'>): CodePhase {
  if (d.phase) return d.phase
  if (d.pr && d.pr.state !== 'open') return 'done'
  if (d.state === 'failed') return 'failed'
  if (d.state === 'stopped') return 'stopped'
  if (d.state === 'waiting') return 'needs_you'
  if (d.state === 'queued' || d.state === 'running' || d.live) return 'running'
  return (d.commitsAhead ?? 0) > 0 || d.dirty || (d.commitsAhead === undefined && d.filesCount > 0) ? 'ready' : 'no_changes'
}

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`

/** "3 commits · 5 files · +120 −14 · pushed": what the server measured with git. Undefined when nothing was measured. */
export function factsLine(d: Pick<CodeCardData, 'commitsAhead' | 'filesChanged' | 'insertions' | 'deletions' | 'pushed' | 'dirty'>): string | undefined {
  const p: string[] = []
  if (d.commitsAhead !== undefined) p.push(n(d.commitsAhead, 'commit'))
  if (d.filesChanged !== undefined) p.push(n(d.filesChanged, 'file'), `+${d.insertions ?? 0} −${d.deletions ?? 0}`)
  if (d.pushed !== undefined) p.push(d.pushed ? 'pushed' : 'not pushed')
  if (d.dirty) p.push('uncommitted changes')
  return p.length ? p.join(' · ') : undefined
}

/** The worker's claim as plain text: markdown marks removed, whitespace folded, cut at `max` on a word. `more` = there is more to read. */
export function summaryExcerpt(message: string | undefined, max = 600): { text: string; more: boolean } | undefined {
  const t = (message ?? '').trim()
  if (!t) return undefined
  const plain = t
    .replace(/```[a-z]*\n?/gi, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '').replace(/^[ \t]*[-*][ \t]+/gm, '• ').replace(/(\*\*|__|`)/g, '')
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  if (plain.length <= max) return { text: plain, more: false }
  const cut = plain.slice(0, max)
  const sp = cut.lastIndexOf(' ')
  return { text: `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`, more: true }
}

/** Why there is no PR, in plain words, when the server wrote no `prNote`. */
function noPrNote(d: Pick<CodeCardData, 'reviewOn' | 'branch'>): string {
  const b = d.branch ?? 'its branch'
  return d.reviewOn === 'branch' ? `Pushed to ${b}. No pull request was opened.` : `No remote: work is on branch ${b} only.`
}

export type ActionId = 'open' | 'stop' | 'approve' | 'deny' | 'answer' | 'open_pr' | 'open_diff' | 'resume'
export type MenuId = 'diff' | 'log' | 'refresh' | 'discard'
export interface CardModel {
  phase: CodePhase
  chip: { label: string; tone: Tone }
  title: string
  where: string
  /** Running: the current step and a live elapsed clock; a small "Tell it something" input. */
  step?: string
  clock: boolean
  steer: boolean
  /** Needs you: what it is blocked on (the first lines). */
  wait?: { title: string; detail?: string; /** Why Approve is not offered here. */ note?: string }
  error?: string
  /** Muted line while the repo's auto-approve edits mode is on and the task can still edit. */
  editsLine?: string
  /** Server-measured facts (never the worker's word). */
  facts?: string
  /** The worker's own summary, plain text. */
  summary?: { text: string; more: boolean }
  pr?: NonNullable<CodeCardData['pr']>
  prNote?: string
  doneLine?: string
  /** Buttons shown in the card, at most one primary. */
  actions: { id: ActionId; label: string; primary?: boolean }[]
  /** The ⋯ overflow. `note` states what Discard keeps. */
  menu: { id: MenuId; label: string; note?: string }[]
  /** Cost and turns, only in Dev mode. */
  dev?: { costUsd: number; turns: number }
}

/** What Discard leaves behind, from the facts on the card (the server never deletes unpushed commits or a dirty tree). */
export function discardNote(d: Pick<CodeCardData, 'dirty' | 'commitsAhead' | 'pushed' | 'branch'>): string {
  const kept: string[] = []
  if (d.dirty) kept.push('the uncommitted changes in the worktree')
  if ((d.commitsAhead ?? 0) > 0 && d.pushed === false) kept.push(`${n(d.commitsAhead!, 'unpushed commit')} on ${d.branch ?? 'the branch'}`)
  return kept.length ? `Marks it done and stops it. Kept, not deleted: ${kept.join(' and ')}.` : 'Marks it done, stops it and removes its worktree and branch.'
}

/** The whole command is on the card (the shared rule, which the server enforces on the widget's approve action too). */
export const detailShown = (w: Pick<CodeWaiting, 'command' | 'detail' | 'detailCut' | 'toolName'>): boolean => wholeCommandShown(w)

const LOG: CardModel['menu'][number] = { id: 'log', label: 'Log' }
const lines = (s: string | undefined, k = 2): string | undefined => s?.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, k).join('\n') || undefined

/** Every phase to a card: chip, the sections it shows, its one primary action and the overflow. The view renders this and decides nothing. */
export function cardModel(d: CodeCardData, o: { dev?: boolean } = {}): CardModel {
  const phase = phaseOfCard(d)
  // the branch is noise until there is something to review
  // one word for one state: the step says Starting, so the chip does too
  const base = {
    phase, chip: phaseChip(phase, d.step, d.state), title: d.title, where: d.branch && !['running', 'needs_you'].includes(phase) ? `${d.repo} · ${d.branch}` : d.repo, clock: false, steer: false, actions: [] as CardModel['actions'], menu: [] as CardModel['menu'],
    ...(o.dev ? { dev: { costUsd: d.costUsd, turns: d.turns } } : {}),
  }
  const edits = d.editsAuto && (phase === 'running' || phase === 'needs_you' || phase === 'ready') ? { editsLine: 'Edits are approved automatically' } : {}
  const b = { ...base, ...edits }
  switch (phase) {
    case 'running':
      return { ...b, ...(d.step ? { step: d.step } : {}), clock: true, steer: d.live, actions: [{ id: 'open', label: 'Open' }, { id: 'stop', label: 'Stop' }], menu: [LOG] }
    case 'needs_you': {
      const w = d.waiting
      // Approve is offered only when the whole command is on the card: short, whole (the server did not cut it) and without hidden characters. Otherwise the session tab shows it in full.
      const whole = w?.kind === 'approval' && w.approvalId ? detailShown(w) : true
      // A plan is a compact card here: the first lines, Accept and Reject when the whole plan is on the card; the tab holds the full plan, Edit and the reason.
      const plan = w?.toolName === 'ExitPlanMode' && w.kind === 'approval' && !!w.approvalId
      const act: CardModel['actions'] = plan ? (whole ? [{ id: 'approve', label: 'Accept', primary: true }, { id: 'deny', label: 'Reject' }, { id: 'open', label: 'Open plan' }] : [{ id: 'open', label: 'Read plan', primary: true }, { id: 'deny', label: 'Reject' }])
        : w?.kind === 'approval' && w.approvalId ? (whole ? [{ id: 'approve', label: 'Approve', primary: true }, { id: 'deny', label: 'Deny' }, { id: 'open', label: 'Open' }] : [{ id: 'open', label: 'Open', primary: true }, { id: 'deny', label: 'Deny' }]) : [{ id: 'answer', label: 'Answer', primary: true }, { id: 'open', label: 'Open' }]
      const shown = visible(lines(w?.command ?? w?.detail, whole ? 4 : 2) ?? '') // the command itself; the derived `In <dir>` and `Steps:` lines are the tab's
      return { ...b, ...(w ? { wait: { title: visible(lines(w.title, 1) ?? 'It is waiting for you'), ...(shown ? { detail: shown } : {}), ...(whole ? {} : { note: plan ? 'This plan is long or has hidden characters. Open the plan to read all of it before accepting.' : 'This command is long or has hidden characters. Open the session to read all of it before approving.' }) } } : {}), actions: act, menu: [LOG] }
    }
    case 'ready': {
      const pr = d.pr
      const primary: CardModel['actions'][number] = pr ? { id: 'open_pr', label: 'Open PR', primary: true } : { id: 'open_diff', label: 'Open diff', primary: true }
      return {
        ...b, ...(factsLine(d) ? { facts: factsLine(d) } : {}), ...(summaryExcerpt(d.message) ? { summary: summaryExcerpt(d.message) } : {}),
        ...(pr ? { pr } : { prNote: d.prNote ?? noPrNote(d) }), actions: [primary],
        menu: [...(pr ? [{ id: 'diff' as const, label: 'Diff' }] : []), LOG, { id: 'refresh', label: 'Refresh' }, { id: 'discard', label: 'Discard', note: discardNote(d) }],
      }
    }
    case 'no_changes':
      return { ...base, ...(summaryExcerpt(d.message) ? { summary: summaryExcerpt(d.message) } : {}) }
    case 'failed':
      return { ...base, ...(d.error ? { error: d.error } : {}), ...(d.continued ? {} : { actions: [{ id: 'resume', label: 'Resume', primary: true }] }), menu: [LOG] }
    case 'stopped':
      return { ...base, ...(d.continued ? {} : { actions: [{ id: 'resume', label: 'Resume', primary: true }] }), menu: [LOG] }
    case 'done': {
      const pr = d.pr
      const line = pr?.state === 'merged' ? `PR #${pr.number} merged` : pr?.state === 'closed' ? `PR #${pr.number} closed` : d.mergedLocally ? 'Merged locally' : d.discarded ? 'Discarded' : 'Finished'
      return { ...base, doneLine: line }
    }
  }
}
