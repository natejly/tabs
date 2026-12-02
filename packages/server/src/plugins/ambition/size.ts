import type { AmbitionLevel } from '@boathouse/protocol'

export type Size = 'chat' | 'task' | 'big'

const ACTION = /\b(build|fix|write|research|analy[sz]e|debug|plan|design|set ?up|migrate|compare|audit|implement|create|refactor|investigate|optimi[sz]e|redesign|draft|figure out|find out|improve|automate|develop|diagnose|profile|benchmark|integrate|deploy|summari[sz]e|review|rewrite|overhaul)\b/i
const BIG_VERB = /\b(build|implement|redesign|migrate|audit|research|refactor|overhaul|rewrite|develop|architect)\b/i
const SCOPE = /\b(app|system|codebase|repo|project|pipeline|platform|architecture|infrastructure|feature|service|product|website|framework|everything|end[- ]to[- ]end|thoroughly|entire|whole|complete)\b/i

// "whats the update on X", "did the audit finish", "staus?": asking about work already running, not new work.
const STATUS = /^\W*(?:(?:so|ok|hey|and)\b\W*)?(?:(?:what'?s|whats|what is|how'?s|hows|how is|where'?s)\b.*\b(?:updates?|status|staus|progress|news|going)\b|any\s+(?:updates?|status|news|progress)\b|where are we\b|(?:is|are|did|has|have|does)\s+(?!there\b|any\b)(?:\w+\s+){1,4}?(?:done|finish(?:ed)?|ready|complete[d]?|going|working)(?:\s+\w+){0,2}\W*$|(?:stat?us|progress|updates?|lmk)\b\W*(?:on|of|\?)?)/i
// Short only: longer messages carry instructions. "is there a way..." / "any way we can..." are requests, not status.
// A fresh instruction tacked on ("...and fix the failing ones") makes it real work again.
const THEN_DO = new RegExp(`\\b(?:and|then|also|please)\\s+(?:${ACTION.source.slice(3, -3)})\\b`, 'i')

// Pasted material is context, not the ask: counting it made every pasted log or doc "big" (7% of owner messages).
// Drops fenced code, `>` quotes, and runs of 5+ consecutive non-list lines (logs, emails, docs; typed prose is rarely 5 unbroken lines).
// ponytail: a paste on one long line still counts as typed; a real fix needs a model.
function stripPaste(t: string): string {
  const out: string[] = []
  let run: string[] = []
  const flush = () => { if (run.length < 5) out.push(...run); run = [] }
  for (const line of t.replace(/```[\s\S]*?(```|$)/g, '\n').split('\n')) {
    if (/^\s*>/.test(line)) { flush(); continue }
    if (!line.trim() || /^\s*(\d+[.)]|[-*•])\s/.test(line)) { flush(); out.push(line); continue }
    run.push(line)
  }
  flush()
  return out.join('\n')
}

/** Local, deterministic gate for an owner message: chat (no note), task or big. */
export function sizeOf(text: string): Size {
  const full = text.trim()
  let t = stripPaste(full).trim()
  // Nothing left and no fence or quote: typed lines (one instruction per line), not a paste. Size what it says.
  if (!t && !/```|^\s*>/m.test(full)) t = full
  const words = t.split(/\s+/).filter(Boolean).length
  const asks = (t.match(/\?/g)?.length ?? 0) + (t.match(/^\s*(\d+[.)]|[-*•])\s/gm)?.length ?? 0)
  if (words <= 12 && asks < 3 && STATUS.test(t) && !THEN_DO.test(t)) return 'chat'
  // big needs a real build-scale ask; length or question count alone is at most a task.
  if (BIG_VERB.test(t) && SCOPE.test(t) && words >= 5) return 'big'
  // A short ask beside a paste ("fix this" + code) is still work.
  if ((ACTION.test(t) && (words >= 3 || t !== full)) || words > 60 || asks >= 3) return 'task'
  return 'chat'
}

const PLAN = 'This is real work. In the same message as your first tool calls, call ambition_plan {altitude: the goal behind the goal, depth: the expert method or raw data you will use, range: another field\'s method that applies, verify: what will prove it right}. Then execute; do not restate the plan in text.'
const CREW = 'Big job: split it by field into task workers, add one red-team task worker that tries to break the result, then fold their results together.'

/** The owner-message note for this level and size (undefined = none). */
export function noteFor(level: AmbitionLevel, size: Size): string | undefined {
  if (level === 'off' || size === 'chat' || (level === 'normal' && size === 'task')) return undefined
  return `<ambition>${PLAN}${level === 'high' && size === 'big' ? ` ${CREW}` : ''}</ambition>`
}
