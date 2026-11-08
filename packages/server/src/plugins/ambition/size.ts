import type { AmbitionLevel } from '@boathouse/protocol'

export type Size = 'chat' | 'task' | 'big'

const ACTION = /\b(build|fix|write|research|analy[sz]e|debug|plan|design|set ?up|migrate|compare|audit|implement|create|refactor|investigate|optimi[sz]e|redesign|draft|figure out|find out|improve|automate|develop|diagnose|profile|benchmark|integrate|deploy|summari[sz]e|review|rewrite|overhaul)\b/i
const BIG_VERB = /\b(build|implement|redesign|migrate|audit|research|refactor|overhaul|rewrite|develop|architect)\b/i
const SCOPE = /\b(app|system|codebase|repo|project|pipeline|platform|architecture|infrastructure|feature|service|product|website|framework|everything|end[- ]to[- ]end|thoroughly|entire|whole|complete)\b/i

// "whats the update on X", "did the audit finish", "staus?": asking about work already running, not new work.
const STATUS = /^\W*(?:(?:so|ok|hey|and)\b\W*)?(?:(?:what'?s|whats|what is|how'?s|hows|how is|any|where are we|where'?s)\b.*\b(?:updates?|status|staus|progress|news|going|done|finish(?:ed)?|at)\b|(?:is|are|did|has|have|does)\b.*\b(?:done|finish(?:ed)?|ready|complete[d]?|going|working)\b|(?:stat?us|progress|updates?|lmk)\b\W*(?:on|of|\?)?)/i
// A fresh instruction tacked on ("...and fix the failing ones") makes it real work again.
const THEN_DO = new RegExp(`\\b(?:and|then|also|please)\\s+(?:${ACTION.source.slice(3, -3)})\\b`, 'i')

/** Local, deterministic gate for an owner message: chat (no note), task or big. */
export function sizeOf(text: string): Size {
  const t = text.trim()
  const words = t.split(/\s+/).filter(Boolean).length
  const asks = (t.match(/\?/g)?.length ?? 0) + (t.match(/^\s*(\d+[.)]|[-*•])\s/gm)?.length ?? 0)
  if (words <= 20 && asks < 3 && STATUS.test(t) && !THEN_DO.test(t)) return 'chat'
  if (words > 150 || asks >= 3 || (BIG_VERB.test(t) && SCOPE.test(t) && words >= 5)) return 'big'
  if ((ACTION.test(t) && words >= 3) || words > 60) return 'task'
  return 'chat'
}

const PLAN = 'This is real work. In the same message as your first tool calls, call ambition_plan {altitude: the goal behind the goal, depth: the expert method or raw data you will use, range: another field\'s method that applies, verify: what will prove it right}. Then execute; do not restate the plan in text.'
const CREW = 'Big job: split it by field into task workers, add one red-team task worker that tries to break the result, then fold their results together.'

/** The owner-message note for this level and size (undefined = none). */
export function noteFor(level: AmbitionLevel, size: Size): string | undefined {
  if (level === 'off' || size === 'chat' || (level === 'normal' && size === 'task')) return undefined
  return `<ambition>${PLAN}${level === 'high' && size === 'big' ? ` ${CREW}` : ''}</ambition>`
}
