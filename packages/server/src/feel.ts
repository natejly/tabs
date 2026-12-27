import { MIN_ROUTINE_INTERVAL_MIN, type DangerId, type Persistence } from '@boathouse/protocol'
import type { DB } from './db.js'
import { kvGet, kvSet } from './db.js'
import type { Ctx } from './ctx.js'
import { apiMergeWrite, azInvokeWrite, execRuns, gitForceOrReset, graphqlFromFile, parse, SHELL_NAMES, shellProgram, stripInertHeredocs, unwrap, wordsAfter } from './destructive.js'

export const GAP_MS = 30 * 60 * 1000
export const CHECKIN_MS = 20 * 60 * 1000
export const CORRECTION_PREFIX = 'Correction: '
export const CONFIRMED_PREFIX = 'Confirmed: '

const clip = (s: string): string => {
  let out = s.replace(/\s+/g, ' ').trim()
  while (Buffer.byteLength(out) > 280 && out.length) out = out.slice(0, -1)
  return out
}

/** Memory line for a thumb, or nothing when a down vote has no note. */
export function feedbackLine(vote: 'up' | 'down', note: string, reply: string): string | undefined {
  if (vote === 'down') {
    const n = note.trim()
    return n ? clip(CORRECTION_PREFIX + n) : undefined
  }
  const body = reply.replace(/\s+/g, ' ').trim()
  return body ? clip(CONFIRMED_PREFIX + body) : undefined
}

const NARR = /^(let me|i'll|i will|i'm going to|i am going to|now i|looking|checking|reading|opening|running|going to|first,? i|next,? i|alright|okay,?\s+i|sure,|one moment|hang on)\b/i
const MILE = /\b(blocked|waiting on|failed|decided|instead|can't|cannot|found|result|plan|because|error)\b/i

const STOCK_OPENERS = new Set([
  'on it', 'on it, checking now', 'working on it', 'checking now', 'checking', 'let me check', "i'll check", "i will check",
  'looking into it', 'looking into this', 'sure', 'got it', 'one moment', 'hang on',
])

/** First sentence, lowercased, without a trailing period. */
export function openerOf(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  const sentence = line.split(/(?<=[.!])\s/)[0] ?? line
  return sentence.replace(/[.!]+$/, '').trim().toLowerCase()
}

/** Stock openers used more than once. Empty when each opener is used at most once. */
export function repeatedStockOpeners(turns: string[]): string[] {
  const seen = new Map<string, number>()
  const flagged: string[] = []
  for (const t of turns) {
    const o = openerOf(t)
    if (!STOCK_OPENERS.has(o)) continue
    const n = (seen.get(o) ?? 0) + 1
    seen.set(o, n)
    if (n === 2) flagged.push(o)
  }
  return flagged
}

/** Mid-task filler. A milestone (result, decision, blocker, plan change) is not filler. */
export function isNarration(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 240 || t.includes('\n')) return false
  if (MILE.test(t)) return false
  return NARR.test(t)
}

const cmdOf = (input: Record<string, unknown>): string => (typeof input.command === 'string' ? input.command : typeof input.cmd === 'string' ? input.cmd : '')

export const WRITERS = new Set(['file_create', 'file_edit', 'box_write_file', 'box_edit_file', 'host_write_file', 'host_edit_file', 'docs_create', 'docs_append'])
const READERS = new Set(['file_read', 'box_read_file', 'host_read_file'])
const pathOf = (i: Record<string, unknown>): string => (typeof i.path === 'string' ? i.path : typeof i.name === 'string' ? i.name : '').trim()
const BUILD = /\b(pnpm|npm run|yarn)( -r| --filter \S+)? (build|lint|typecheck)\b|\b(tsc|eslint|cargo (build|check)|go (build|vet))\b/
const BUILD_FAILED = /error TS\d+|\berror:|\bfailed\b|\bERR_/i

/** A prior tool call of the same turn, enough to tell what it wrote. */
export interface EarlierCall { name: string; input: Record<string, unknown>; output: string; isError: boolean }

const TEST = /\b(pnpm test|npm test|vitest|pytest|go test|cargo test|pnpm typecheck)\b/
const TEST_FAILED = /\b[1-9]\d* (failed|failing|failures)\b|^# fail [1-9]|\bFAIL(ED)?\b/m
/** A pipe, `;` or `&` hands back another command's exit code, not the check's. */
const MASKS_EXIT = /\||;|\n|(?<![&>\d])&(?![&>\d])/
/** The footer the shell tools append. Read it before the output is cut; anything that is not a number is a failure. */
export function exitOf(output: string): number | undefined {
  const m = /\[exit code: ([^\]\n]+)\]\s*$/.exec(output)
  return m ? (/^-?\d+$/.test(m[1]!) ? Number(m[1]) : -1) : undefined
}
/** A shell call that is itself a check, so it does not count as a change that needs one. */
export const isCheckCommand = (input: Record<string, unknown>): boolean => [TEST, BUILD, /\bgit\s+(commit|merge)\b/].some((r) => r.test(cmdOf(input)))

/** A check that backs a verdict: a test, merge, or commit that succeeded; a clean build/lint; or a read-back of something an `earlier` call of this turn wrote. */
export function looksVerified(name: string, input: Record<string, unknown>, output: string, isError: boolean, earlier: EarlierCall[] = [], exitCode?: number): boolean {
  if (isError) return false
  const cmd = cmdOf(input)
  const exit = cmd ? exitCode ?? exitOf(output) : undefined
  if (exit !== undefined && exit !== 0) return false
  const own = exit === 0 && !MASKS_EXIT.test(cmd) // then the code says it all, whatever the words
  if (TEST.test(cmd)) return own || (/\b(pass(ed)?|ok|success)\b/i.test(output) && !TEST_FAILED.test(output))
  if (BUILD.test(cmd)) return own || !BUILD_FAILED.test(output)
  const wrote = earlier.filter((e) => !e.isError && WRITERS.has(e.name))
  if (READERS.has(name)) return pathOf(input) !== '' && wrote.some((e) => pathOf(e.input) === pathOf(input))
  if (name === 'docs_read') return typeof input.id === 'string' && input.id !== '' && wrote.some((e) => e.input.id === input.id || e.output.includes(input.id as string))
  if (name === 'web_fetch') return typeof input.url === 'string' && input.url !== '' && wrote.some((e) => e.output.includes(input.url as string))
  return /\bgit\s+(commit|merge)\b/.test(cmd) && name !== ''
}

/** Tool failures a Bot may absorb before it must report, and give-up auto-continues it gets, per persistence level. */
export const FAIL_LIMIT: Record<Persistence, number> = { low: 2, normal: 3, high: 5 }
export const GIVEUP_CONTINUES: Record<Persistence, number> = { low: 0, normal: 1, high: 2 }

/** Rung groups by tool name: a group is "available" if any tool is offered, "tried" if any ran this turn. */
const ROUTES: [string, (n: string) => boolean][] = [
  ['the web (web_search, web_fetch)', (n) => n === 'web_search' || n === 'web_fetch'],
  ['your own computer (box_*)', (n) => n.startsWith('box_')],
  ['the browser (computer tool)', (n) => n === 'computer'],
  ['the owner\'s computer (host_*, needs approval)', (n) => n.startsWith('host_')],
  ['a skill or more tools (skill, tool search)', (n) => n === 'skill' || n === 'tool_search' || n.startsWith('tool_search_') || n.startsWith('load_')],
  ['a worker (task), or a coding CLI for real repo coding (code)', (n) => ['task', 'run_in_background', 'code'].includes(n)],
]

/** Route groups that are offered (available) but not used yet this turn. */
export function untriedRoutes(available: string[], used: Set<string>): string[] {
  return ROUTES.filter(([, f]) => available.some(f) && ![...used].some(f)).map(([label]) => label)
}

/** Appended to a failed tool's error. Tells the Bot to try another route until the persistence limit, then to report. `priorFails` counts this tool, `priorTotal` the whole run. */
export function errorNudge(tool: string, reason: string, priorFails: number, persistence: Persistence, untried: string[], priorTotal = priorFails): string {
  const why = reason.replace(/\s+/g, ' ').trim().slice(0, 200).replace(/\.+$/, '') // the template adds the period
  // The call's own arguments were wrong: fixing them is the move, not another route. The call site passes only the first line, so match that.
  const badInput = /Invalid input for|must be a string|"old" not found|"old" matches \d+ times|unknown op|is at version/.test(why)
  // The limit is per tool, so one flaky tool does not use up the budget of unrelated ones; the run total (2x) is the backstop.
  if (priorFails + 1 >= FAIL_LIMIT[persistence] || priorTotal + 1 >= 2 * FAIL_LIMIT[persistence]) return `<system-note>Tool failed: ${tool}. Reason: ${why}. Too many failures. Stop and tell the owner plainly which step failed, why, and that it is not done; name the routes you tried. Do not describe it as done or in progress. Do not guess a result.</system-note>`
  const alt = badInput ? ` Fix the input and call ${tool} again; do not switch tools for this.` : untried.length ? ` Try an alternative: ${untried.join('; ')}.` : ' Try a different approach.'
  return `<system-note>Tool failed: ${tool}. Reason: ${why}. Do not end the turn on this. This is an error, not a permission denial.${alt} Do not guess a result. If you end up stopping, say which step failed and that it is not done.</system-note>`
}

/** Promise-without-action nudges per run, by persistence. */
export const PROMISE_NUDGES: Record<Persistence, number> = { low: 1, normal: 2, high: 2 }

// An action verb follows (not remember/note/"do it myself": those commit to nothing a tool call could do). The last sentence says the model itself will act now ("I'll create it", "Let me run", "Next I'll", "Now I'm going to"), or the reply ends on a colon.
const ANNOUNCE = /\b(?:i(?:'|’)ll|i will|i(?:'|’)m going to|i am going to|i(?:'|’)m about to|let me|next,? i(?:'|’)ll|now,? i(?:'|’)ll)\s+(?:(?:also|now|first|just|then|go ahead and|quickly)\s+)*(?:create|write|run|execute|check|look|search|find|open|read|fetch|pull|grab|update|edit|change|fix|patch|add|remove|delete|rename|move|install|build|test|start|draft|make|set up|send|save|apply|generate|try)\b/i
// Waiting on the owner: a question, an offer, or a request for approval.
const WAITING = /\b(?:once you|when you|after you|if you(?:'|\u2019)?d|if you would|if you want|if you like|if you prefer|let me know|want me to|would you like|shall i|should i|do you want|your (?:ok|okay|go|go-ahead|approval|confirmation|call|decision|reply|answer|word|say-so)|(?:once|when|after|if|until|as soon as) you (?:give|say|confirm|approve|reply|respond|pick|choose|decide)\b|works for you|approv|permission|confirm|before i (?:send|proceed|go ahead))/i
// The last sentence is conditioned on the owner ("Once I have the files, I'll...", "Send those and I'll...").
const OWNER_COND = /\b(?:(?:once|after|when) i (?:have|get|receive|hear|see)|if you (?:send|attach|share|paste|give|upload|tell|reply))\b|^(?:please )?(?:send|attach|tell|paste|share|give|reply|confirm|pick|choose|say|approve|let me know|upload|turn on)\b[^.!?]*\band i(?:'|\u2019)ll\b/i
// The reply says outright that it is blocked on the owner.
const BLOCKED_ON_YOU = /\bi(?:'|\u2019)?m waiting (?:on|for) you\b|\bi need\b[^.!?\n]*\bfrom you\b/i
// A commitment for later or for the background, not for right now.
const LATER = /\b(?:tomorrow|tonight|later|next (?:week|month|time|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|this (?:evening|afternoon|weekend)|at \d{1,2}(?::\d{2})?\s*(?:am|pm)?|in (?:\d+|a few|an?) (?:minutes?|hours?|days?|weeks?)|remind you|keep an eye|monitor|check back|whenever|every (?:day|morning|week|hour))\b/i

const lastSentence = (text: string): string => {
  const t = text.trim()
  const parts = t.split(/(?<=[.!?:])\s+|\n+/).filter(Boolean)
  return parts[parts.length - 1] ?? t
}

/** The reply asks, offers, or says it is waiting on the owner. */
const waitsOnOwner = (t: string): boolean => /\?["')\]]*$/.test(t) || WAITING.test(lastSentence(t)) || OWNER_COND.test(lastSentence(t)) || BLOCKED_ON_YOU.test(t)

/** Recovery nudges per run, by persistence. */
export const RECOVER_NUDGES: Record<Persistence, number> = { low: 1, normal: 2, high: 3 }
// Only the owner can fix these: a sign-in, a code, a captcha.
const OWNER_ONLY = /\b(?:sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|password|captcha|2fa|verification code|passcode)\b/i

/** A final reply that ends the turn while the last tool call errored: not a question, not waiting on the owner, not a sign-in wall. */
export const endsOnRecoverable = (text: string): boolean => !waitsOnOwner(text.trim()) && !OWNER_ONLY.test(text)

/** Appended as a user note when a turn ends on a tool error the Bot could still work around. */
export const recoverNudge = (tool: string, reason: string): string =>
  `<system-note>Your last step failed (${tool}: ${reason.replace(/\s+/g, ' ').trim().slice(0, 160).replace(/\.+$/, '')}) and the task is not done. Read the error and try the obvious fix or another route. If only the owner can unblock it, say exactly what you need.</system-note>`

/** The reply announces an action the model would do now but made no tool call. Not a question, not waiting on the owner, not a later commitment. */
export function promisesAction(text: string, awaitingOwner = false): boolean {
  const t = text.trim()
  if (!t || awaitingOwner || waitsOnOwner(t) || LATER.test(lastSentence(t))) return false
  return ANNOUNCE.test(lastSentence(t)) || t.endsWith(':')
}

/** Appended as a user note when a reply announced an action and made no call. */
export const PROMISE_NUDGE = '<system-note>You said you would act but made no tool call, so nothing happened. If you meant to act, make the call now. If you are waiting on the owner, say so plainly.</system-note>'

/** Appended when a turn would end on a change nobody checked. */
export const VERIFY_NUDGE = '<system-note>You changed something and have not checked it since the last change. Check it once now (run the test or build, or read it back), then report what you saw. Do not repeat anything that sends, buys or deletes. If it cannot be checked, say so and end.</system-note>'

/** The reply says why the plan stopped (waiting, blocked, failed, asking), so open steps are not a surprise. */
export const planBlocked = (text: string): boolean => /\?["')\]]*\s*$/.test(text.trim()) || WAITING.test(text) || /\b(?:blocked|waiting on|failed|can(?:'|\u2019)t|cannot|unable|stopped|cancel)/i.test(text)

/** Appended when a reply ended the turn while this turn's own plan still had runnable open steps. */
export const planNudge = (titles: string[]): string =>
  `<system-note>Your plan still has open steps: ${titles.map((t) => `"${t.slice(0, 80)}"`).join('; ')}. Continue them. If a step no longer applies, or cannot be done, mark it cancelled or failed with a reason using todo_write. If you need the owner, ask plainly.</system-note>`

const GIVEUP = /\b(i can(?:'|\u2019)?t|i cannot|i(?:'|\u2019)m unable to|i am unable to|i(?:'|\u2019)m not able to|i wasn(?:'|\u2019)t able to|i was not able to|not possible for me|i (?:don(?:'|\u2019)t|do not) have (?:access|a way|the ability)|no way for me to|you(?:'|\u2019)ll need to (?:do|handle) (?:this|it) yourself)\b/i
const STOP = /\b(approv|permission|denied|declined|need your ok|your ok|can(?:'|\u2019)?t wait|cannot wait)/i

/** A final reply that gives up, not one that waits on an approval or offers the owner a choice. */
export function givesUp(text: string): boolean {
  const last = lastSentence(text) // an early "I can't X, so I did Y" is not giving up
  return GIVEUP.test(last) && !STOP.test(last) && !/\?\s*$/.test(text.trim())
}

/** Appended as a user note when a give-up reply is sent back for another try. */
export const giveUpNudge = (untried: string[]): string =>
  `<system-note>Do not give up yet. Untried routes: ${untried.join('; ')}. Try at least two of these, web-search how to do it, then if still blocked name the routes you tried and the exact blocker.</system-note>`

const segs = (cmd: string) => cmd.replace(/['"]/g, '').split(/&&|\|\||;|\||\n/)
const words = (seg: string) => seg.trim().split(/\s+/).filter(Boolean)

const seq = (a: string[], ...w: string[]): boolean => a.some((_, i) => w.every((x, k) => a[i + k] === x))
const flagOn = (a: string[], f: string): boolean => a.some((x, i) => x === f && !/^(false|no|0)$/i.test(a[i + 1] ?? '')) || a.some((x) => x.startsWith(`${f}=`) && !/=(false|no|0)$/i.test(x))
/** Merge (any form) on gh, glab, tea and az, by CLI and by API write: the owner's on every forge. Leading flags (`-R x`) do not hide the subcommand. */
/** The verb is one of the first two words after the group (known value flags skipped); when an unknown flag comes first its value cannot be told from the verb, so every word is searched. Over-flooring is safe. */
const hasVerb = (a: string[], groups: string[], verbs: string[]): boolean => {
  const w = wordsAfter(a, groups)
  return !!w && (w.odd ? w.words : w.words.slice(0, 2)).some((x) => verbs.includes(x))
}
function mergeArgs(name: string, a: string[]): boolean {
  const api = a.indexOf('api') >= 0 ? a.slice(a.indexOf('api') + 1) : undefined
  if (api && ['gh', 'glab', 'tea'].includes(name) && (apiMergeWrite(api) || (name === 'gh' && graphqlFromFile(api)))) return true
  // the verb is one of the first two words after the group: flags and their values (`-R o/r`, `--login x`) between them never hide it. Over-flooring is safe.
  const verb = (groups: string[], verbs: string[]): boolean => hasVerb(a, groups, verbs)
  if (name === 'gh') return verb(['pr'], ['merge'])
  if (name === 'glab') return verb(['mr'], ['merge', 'accept'])
  if (name === 'tea') return verb(['pulls', 'pull', 'pr', 'prs'], ['merge', 'm'])
  if (name === 'az') {
    const completes = a.some((x, i) => x === '--status' && /^completed$/i.test(a[i + 1] ?? '')) || a.some((x) => /^--status=completed$/i.test(x)) || flagOn(a, '--auto-complete') || flagOn(a, '--bypass-policy') || flagOn(a, '--squash') || a.includes('--merge-commit-message')
    const rest = a.indexOf('rest') >= 0 ? a.slice(a.indexOf('rest') + 1) : undefined
    return (seq(a, 'repos', 'pr', 'update') || seq(a, 'repos', 'pr', 'create')) && completes || (!!rest && apiMergeWrite(rest)) || (seq(a, 'devops', 'invoke') && azInvokeWrite(a))
  }
  return false
}
const repoDelete = (name: string, a: string[]): boolean => {
  const verb = (groups: string[]): boolean => hasVerb(a, groups, ['delete'])
  return (name === 'gh' && verb(['repo'])) || (name === 'glab' && verb(['repo'])) || (name === 'tea' && verb(['repos', 'repo'])) || (name === 'az' && verb(['repos']))
}
const anyCmd = (cmd: string, hit: (name: string, a: string[]) => boolean): boolean => parse(cmd).some((argv) => anyArgv(argv, hit))
const anyArgv = (argv: string[], hit: (name: string, a: string[]) => boolean): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  const name = u.name.toLowerCase()
  if (SHELL_NAMES.includes(name)) { const sp = shellProgram(u); return !!sp && anyCmd(sp.text, hit) }
  if (name === 'eval') return anyCmd(u.args.join(' '), hit)
  return !!execRuns(name, u.args)?.cmds.some((c) => anyArgv(c, hit)) || hit(name, u.args)
}
/** Is this command a merge on any forge (for the card heading, which says merge rather than force-push). */
export const mergeHit = (cmd: string): boolean => anyCmd(cmd, mergeArgs)
/** Is this command a repository deletion on any forge (card heading). */
export const repoDeleteHit = (cmd: string): boolean => anyCmd(cmd, repoDelete)

/** A git force push (--force*, -f, +refspec) or hard reset in any simple command, through wrappers, sh -c, eval, $(...) and `\git`; shared with Claude Code's `dangerous`. */
export function forceOrReset(cmd: string): boolean {
  return parse(cmd).some(forceArgv)
}
const forceArgv = (argv: string[]): boolean => {
  const u = unwrap(argv)
  if (!u) return false
  if (u.unsure) return u.unsure !== 'ssh' // fails closed: operands that cannot be read are a floor hit (ssh runs elsewhere: its heading is not force-push)
  const name = u.name.toLowerCase()
  if (name === 'git') return gitForceOrReset(u.args)
  if (mergeArgs(name, u.args) || repoDelete(name, u.args)) return true // merge is the owner's on every forge, in every form
  if (SHELL_NAMES.includes(name)) {
    const sp = shellProgram(u)
    return !!sp && forceOrReset(sp.text) // text that is not literal asks through isDestructive; a force-push heading needs the words
  }
  if (name === 'eval') return forceOrReset(u.args.join(' '))
  const ex = execRuns(name, u.args)
  return !!ex && (ex.open || ex.cmds.some(forceArgv))
}

function deleteOutside(cmd: string, cwd?: string): boolean {
  if (!/\b(rm|unlink|rmdir|shred)\b/.test(cmd)) return false
  const skip = new Set(['rm', 'unlink', 'rmdir', 'shred', 'sudo', 'doas', 'env', 'command'])
  const paths = segs(cmd).flatMap((seg) => words(seg).filter((p) => !p.startsWith('-') && !skip.has(p)))
  const root = cwd ? cwd.replace(/\/$/, '') : ''
  const outside = (p: string) => {
    if (p === '.' || p.startsWith('./')) return false
    if (p === '/' || p.startsWith('~') || p.startsWith('$HOME') || p.includes('..')) return true
    if (!p.startsWith('/')) return false
    if (!root) return true
    return p !== root && !p.startsWith(root + '/')
  }
  return paths.some(outside)
}

export const SEND_NAME = /(^|_)(send|mail|imessage|sms|reply)(_|$)|send_thing/i
/** Forge CLI comment/review/create: a send for normal modes, but waived under a Bot's Skip (GitHub actions are allowed). */
const FORGE_SEND = String.raw`\bgh\s+(issue|pr)\s+(comment|review|create)\b|\bglab\s+(mr|issue)\s+(note|approve|create)\b|\btea\s+(pulls?|prs?|issues?)\s+(create|approve|reject|review|comment)\b|\btea\s+comment\b`
const SEND_REST = String.raw`\b(sendmail|mailx|msmtp|swaks|ssmtp|mutt|neomutt|himalaya)\b|\bmail\s+-s\b|\bimsg\s+send\b|\bshortcuts\s+run\b|\bgit\s+send-email\b|osascript[\s\S]*(Messages|Mail)[\s\S]*send|mail\/send|chat\.postMessage|hooks\.slack\.com|api\.telegram\.org|api\.twilio\.com|\bses\s+send-email\b|smtps?:\/\/|\baz\s+repos\s+pr\s+(create|set-vote|reviewers)\b|(?=[\s\S]*(?:-X\s*POST|--method\s+POST|\s-[fF]\s))[\s\S]*api\.github\.com\S*\/(comments|reviews)\b`
export const SEND_CMD = new RegExp(`${SEND_REST}|${FORGE_SEND}`, 'i')
const SEND_CMD_NO_FORGE = new RegExp(SEND_REST, 'i')
/** Command text only: bare checkout|pay|charge|buy are everyday words (`git checkout`, `grep charge`); a tool NAME with those tokens is PAY_NAME. */
export const PAY = /\b(stripe|venmo|paypal|zelle)\b|api\.stripe\.com|checkout\.stripe\.com|\/charges\b|\/payment_intents\b|\/checkout\/sessions\b/i
const PAY_NAME = /(^|_)(purchase|checkout|stripe|venmo|paypal|zelle|pay|payment|charge|buy|invoice|transfer)(_|$)/i
/** camelCase and hyphens to snake, so gmailSend / send-message hit the token regexes (\b treats _ as a word char). */
const snake = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/-/g, '_')
/** What a call's text is scanned as: the command (inert heredoc bodies are data, not commands), plus what a host_session_* tool types into a terminal. */
const textOf = (name: string, input: Record<string, unknown>): string => {
  const cmd = stripInertHeredocs(cmdOf(input))
  return name.startsWith('host_session_') && typeof input.input === 'string' ? `${cmd} ${input.input}` : cmd
}
// One send / payment test for dangerHit and skipFloor, so the two cannot disagree. A host_session_* name is a keystroke tool, never a send by name.
const sendHit = (name: string, cmd: string): boolean => (!name.startsWith('host_session_') && SEND_NAME.test(snake(name))) || SEND_CMD.test(cmd)
/** Skip variant: gh/glab/tea comment, review and create are waived; every other send (mail, Slack, SMS, curl to GitHub comments) still counts. */
const sendHitNoForge = (name: string, cmd: string): boolean => (!name.startsWith('host_session_') && SEND_NAME.test(snake(name))) || SEND_CMD_NO_FORGE.test(cmd)
const payHit = (name: string, cmd: string): boolean => PAY_NAME.test(snake(name)) || PAY.test(cmd)
const SYSTEM = /\b(sudo|doas|launchctl|systemctl|diskutil|shutdown|reboot|halt|poweroff|csrutil|nvram|pfctl|mkfs)\b|\bdefaults\s+write\b/i
const SECRET = /(\.ssh|id_rsa|\.env\b|credentials|keychain|security\s+find-|api[_-]?key|secret[_-]?key|AWS_SECRET|GITHUB_TOKEN)/i
const EGRESS = /\b(curl|wget|nc|ncat|scp|rsync|pbcopy|mail|sendmail)\b/

function secretExfil(cmd: string, blob: string): boolean {
  if (/(^|[\s;&|])(printenv|env)\b/.test(cmd) && EGRESS.test(cmd)) return true
  return SECRET.test(blob) && EGRESS.test(cmd)
}

const VAULT_NAME = /^vault_(request|http|use|reveal)/
const VAULT_ANY = /^vault_/
const ACCOUNT_NAME = /(^|_)(device|devices)_(pair|revoke)|(^|_)(change|reset|set)_(password|passcode|2fa)|(^|_)(revoke|rotate)_(token|key|access)/i

/** `irreversible`: the tool itself says this call cannot be undone (`ToolDef.irreversible`). */
export interface DangerOpts { outbound?: boolean; cwd?: string; irreversible?: boolean }

/** First enabled danger rule this call matches. */
export function dangerHit(name: string, input: Record<string, unknown>, enabled: readonly string[], o: DangerOpts = {}): DangerId | undefined {
  const on = (id: DangerId) => enabled.includes(id)
  const cmd = textOf(name, input)
  const blob = `${name} ${cmd}`
  if (on('force-push') && forceOrReset(cmd)) return 'force-push'
  if (on('delete-outside') && deleteOutside(cmd, o.cwd ?? (name.startsWith('box_') ? '/home/box' : undefined))) return 'delete-outside'
  if (on('send') && (o.outbound || sendHit(name, cmd))) return 'send'
  if (on('payment') && payHit(name, cmd)) return 'payment'
  if (on('secrets') && (VAULT_NAME.test(name) || secretExfil(cmd, blob))) return 'secrets'
  if (on('permanent-delete') && o.irreversible) return 'permanent-delete'
  if (on('account-security') && ACCOUNT_NAME.test(name)) return 'account-security'
  if (on('system') && SYSTEM.test(cmd)) return 'system'
  return undefined
}

const WATCH = /\b(?:keep an eye on|let me know when|ping me when|tell me when)\b\s+(.{3,80})/i
const EVERY_MORNING = /\bevery (?:weekday )?morning\b/i
const EVERY_WEEK = /\b(?:every week|each week|every monday)\b/i
const UNSURE = /\b(?:maybe|sometimes|occasionally|if you think|when you can)\b/i
/** A standing request, not a statement: starts with the schedule then a verb ("Every morning, summarize ..."), or starts with an imperative and carries the schedule. */
const ASK = '(?:send|check|summari[sz]e|brief|give|tell|remind|post|email|look|review|run|find|pull|compile|update|text|ping|draft|scan|fetch|read|list|search|report)'
const SCHEDULE = '(?:every (?:weekday )?morning|every day|daily|every week|each week|every monday|each day)'
const ASKED = new RegExp(`^(?:please\\s+|can you\\s+|could you\\s+)?(?:${SCHEDULE}[,:]?\\s+(?:please\\s+)?${ASK}\\b|${ASK}\\b.*\\b(?:every (?:weekday )?morning|every day|daily|every week|every monday)\\b)`, 'i')
const YOU = /^(?:you|i|we|it|they)\b/i

export interface RoutineIntent {
  action: 'create' | 'offer'
  name: string
  prompt: string
  cron: string
  until?: boolean
  /** Epoch ms for a one-shot reminder. */
  onceAt?: number
  reminder?: string
}

const REMIND = /\bremind me(?:\s+(?:to|about|that))?\s+(.{3,120})/i
const CLOCK = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+([01]?\d|2[0-3]):([0-5]\d)\b/i
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const WEEKDAY = new RegExp(`\\b(?:on\\s+|next\\s+)?(${DAYS.join('|')})\\b`, 'i')
const DURATION = /\bin\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\b/i

/** Offset (ms) of `tz` from UTC at the instant `t`. */
function zoneOffset(t: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(t))
  const n = (k: string) => Number(p.find((x) => x.type === k)?.value)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(t / 1000) * 1000
}

/** Epoch of the wall clock y-m-d h:mi in `tz` (d may overflow the month). Two passes settle the DST offset. */
function zoned(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const wall = Date.UTC(y, mo, d, h, mi)
  let t = wall - zoneOffset(wall, tz)
  t = wall - zoneOffset(t, tz)
  return t
}

/** Next epoch for "at 3pm" / "tomorrow at 9am" / "on friday at 3pm" / "in 2 hours", in `tz`. Undefined when unsure (no clock time, bad zone, under 15 min away). */
export function remindAt(line: string, now = Date.now(), tz = 'UTC'): number | undefined {
  try {
    const dur = DURATION.exec(line)
    if (dur) {
      const mins = Number(dur[1]) * (/^h/i.test(dur[2]!) ? 60 : 1)
      return mins >= MIN_ROUTINE_INTERVAL_MIN ? now + mins * 60_000 : undefined // a nearer time is left to the model
    }
    const m = CLOCK.exec(line)
    if (!m) return undefined
    let h: number
    let mi: number
    if (m[3]) {
      h = Number(m[1])
      mi = Number(m[2] ?? 0)
      if (h < 1 || h > 12 || mi > 59) return undefined
      const pm = m[3].toLowerCase() === 'pm'
      h = pm ? (h < 12 ? h + 12 : h) : h === 12 ? 0 : h
    } else {
      h = Number(m[4])
      mi = Number(m[5])
    }
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'long' }).formatToParts(new Date(now))
    const n = (k: string) => p.find((x) => x.type === k)!.value
    const [y, mo, d] = [Number(n('year')), Number(n('month')) - 1, Number(n('day'))]
    const wd = WEEKDAY.exec(line)
    let days = /\btomorrow\b/i.test(line) ? 1 : 0
    if (wd) days = (DAYS.indexOf(wd[1]!.toLowerCase()) - DAYS.indexOf(n('weekday').toLowerCase()) + 7) % 7
    let at = zoned(y, mo, d + days, h, mi, tz)
    if (at <= now + 1000) at = zoned(y, mo, d + days + (wd ? 7 : 1), h, mi, tz)
    return at
  } catch { return undefined }
}

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
export const POINTER_PROMPT_ERROR = 'The prompt only points back at the conversation ("that", "it", or the owner\'s message copied word for word). When it fires you will have no context. Write a self-contained task from context, e.g. "Search LinkedIn for new-grad SWE roles in NYC; send the new ones".'
/** A routine prompt that only points back at the chat ("make that daily") or repeats the owner's words: it would run with no context. */
export function pointerOnlyPrompt(prompt: string, latestUser?: string): boolean {
  const p = flat(prompt)
  return (!!latestUser && p === flat(latestUser)) || (p.split(' ').length <= 8 && /\b(that|this|it|same)\b/.test(p))
}

/** Recurring / watch / remind phrasing. A question that is not a watch is ignored. */
export function routineIntent(text: string, now = Date.now(), tz = 'UTC'): RoutineIntent | null {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (!line || line.length > 400 || pointerOnlyPrompt(line)) return null
  const watch = WATCH.exec(line)
  const recurring = ASKED.test(line)
  const rem = !watch && !recurring ? REMIND.exec(line) : null
  if (!watch && !recurring && !rem) return null
  if (line.includes('?') && !watch) return null
  const unsure = UNSURE.test(line)
  if (watch) {
    const what = watch[1].replace(/[.!]+$/, '').trim().slice(0, 60)
    if (YOU.test(what)) return null // "tell me when you are done": a message to the model, not a watch
    const cron = '0 * * * *'
    const base = { name: `Watch: ${what}`.slice(0, 80), cron, until: true, prompt: `Check whether this happened: ${what}. If it did, call routine_report and stop the watch with done:true. If not, reply NO_REPLY.` }
    return unsure ? { action: 'offer', ...base } : { action: 'create', ...base }
  }
  if (rem) {
    const at = remindAt(line, now, tz)
    const what = rem[1].replace(DURATION, '').replace(/\b(?:(?:on|next)\s+)?(?:tomorrow|tonight|today|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/ig, '').replace(new RegExp(CLOCK.source, 'ig'), '').replace(/[.!]+$/, '').replace(/\s+/g, ' ').replace(/^(?:to|about|that)\s+/i, '').replace(/\s+(?:to|about|that)$/i, '').trim().slice(0, 60)
    // no usable time: only an offer (creates nothing, the model asks once); never default to a daily cron
    if (!at) return { action: 'offer', name: `Reminder: ${what || 'reminder'}`.slice(0, 80), cron: '', prompt: line }
    const base = { name: `Reminder: ${what || 'reminder'}`.slice(0, 80), cron: '', prompt: line, onceAt: at, reminder: `Time to ${what || 'do that'}.`.slice(0, 200) }
    return { action: unsure ? 'offer' : 'create', ...base }
  }
  const cron = EVERY_WEEK.test(line) ? '0 9 * * 1' : EVERY_MORNING.test(line) && /weekday/.test(line) ? '0 8 * * 1-5' : EVERY_MORNING.test(line) ? '0 8 * * *' : '0 9 * * *'
  const base = { name: line.replace(/[.!]+$/, '').slice(0, 80), cron, prompt: line }
  return unsure ? { action: 'offer', ...base } : { action: 'create', ...base }
}

export interface MemoTodo { id: string; content: string; status: string }
export interface ThreadMemo { summary: string; todos: MemoTodo[]; updatedAt: number }

const memoKey = (sessionId: string) => `thread:${sessionId}`

export function loadMemo(db: DB, sessionId: string): ThreadMemo | undefined {
  const raw = kvGet(db, memoKey(sessionId))
  if (!raw) return undefined
  try {
    const m = JSON.parse(raw) as ThreadMemo
    if (!m || typeof m.summary !== 'string' || !Array.isArray(m.todos) || typeof m.updatedAt !== 'number') return undefined
    return m
  } catch { return undefined }
}

/** Start fresh: the chat's rolling resume memo (summary and todos) must not outlive the context it summarised. */
export function forgetMemo(db: DB, sessionId: string): void {
  db.prepare('DELETE FROM settings WHERE key=?').run(memoKey(sessionId))
}

export function saveMemo(db: DB, sessionId: string, m: ThreadMemo): void {
  kvSet(db, memoKey(sessionId), JSON.stringify(m))
}

const MEMO_LINES = 8
const ACK = /^(on it|ok|okay|sure|got it|done)[.!]?$/i

/** Rolling resume: keep results and open asks, drop filler, newest eight lines. */
export function rollMemo(prev: ThreadMemo | undefined, user: string, assistant: string, todos: MemoTodo[], now: number): ThreadMemo {
  const userBit = user.trim().replace(/\s+/g, ' ').slice(0, 160)
  const asst = assistant.trim().replace(/\s+/g, ' ')
  const keep = asst && !isNarration(asst) && !ACK.test(asst) ? asst.slice(0, 220) : ''
  const line = keep ? `${userBit} → ${keep}` : userBit ? `Open: ${userBit}` : ''
  const prevLines = (prev?.summary ?? '').split('\n').filter((l) => l && l !== line && !(keep && l === `Open: ${userBit}`))
  const lines = [...prevLines, line].filter(Boolean)
  const seen = new Set<string>()
  const uniq: string[] = []
  for (let i = lines.length - 1; i >= 0; i--) {
    if (seen.has(lines[i]!)) continue
    seen.add(lines[i]!)
    uniq.push(lines[i]!)
  }
  uniq.reverse()
  while (uniq.length > MEMO_LINES) {
    const open = uniq.findIndex((l) => l.startsWith('Open:'))
    if (open >= 0) uniq.splice(open, 1)
    else uniq.shift()
  }
  return { summary: uniq.join('\n'), todos, updatedAt: now }
}

/** Injected after a restart or a long gap. Undefined when the chat is still warm. */
export function resumeBlock(m: ThreadMemo, now: number, restart: boolean): string | undefined {
  if (!restart && now - m.updatedAt < GAP_MS) return undefined
  if (!m.summary && !m.todos.length) return undefined
  const open = m.todos.filter((t) => t.status === 'pending' || t.status === 'in_progress' || t.status === 'failed')
  return [
    '<resume>',
    'Continue from this. Do not ask the owner to repeat it.',
    m.summary ? `Summary:\n${m.summary}` : '',
    open.length ? `Open:\n${open.map((t) => `- ${t.id} ${t.content} (${t.status})`).join('\n')}` : 'No open todos.',
    '</resume>',
  ].filter(Boolean).join('\n')
}

/** A one-shot check that wakes the Bot to report a long job. Removed when the job finishes. */
export function scheduleCheckin(ctx: Ctx, agentId: string, taskId: string, title: string): string {
  const r = ctx.scheduler.create(agentId, {
    name: `Check: ${title}`.slice(0, 80),
    prompt: `Background job "${title}" (task ${taskId}). Tell the owner only if the state changed, you need a decision, or you are blocked. One or two sentences: done, waiting on X, or failed because Y. If nothing changed, reply NO_REPLY.`,
    trigger: { kind: 'once', at: Date.now() + CHECKIN_MS },
    internal: true,
  })
  kvSet(ctx.db, `checkin:${taskId}`, r.id)
  return r.id
}

export function clearCheckin(ctx: Ctx, taskId: string): void {
  const id = kvGet(ctx.db, `checkin:${taskId}`)
  if (!id) return
  kvSet(ctx.db, `checkin:${taskId}`, '')
  try { ctx.scheduler.remove(id) } catch { /* already gone */ }
}

/** What still asks the owner under a Bot's Skip permissions: vault secrets, sends as the owner (GitHub/forge CLI actions are not sends here), payments, and a call whose caller passes `taint` (browser MCP, Codex outside-sandbox). Force-push/hard reset, a Bot overriding an owner session and imported sessions are approved (audited). Everything else is waived. */
/** Skip is the owner's standing setting on the Bot, so it holds on every turn source: their own messages, woken turns, subagents, routines, heartbeats and Bot-to-Bot wakes. One definition for every Skip check. Skip approves everything; `skipFloor` only names the old floor classes (auto mode and normal modes still ask for them, and the audit row for a Skip approval records which one it was). */
export const skipSource = (_s?: string): boolean => true
export type SkipFloor = 'send' | 'payment' | 'override' | 'force-push' | 'vault' | 'taint' // taint: set by the gate caller, never by skipFloor()
export function skipFloor(name: string, input: unknown, o: { send?: boolean; secret?: boolean; touchid?: boolean; skip?: boolean } = {}): SkipFloor | undefined {
  // THE floors under Skip are the three below (vault, send, payment); to drop one, delete its line when o.skip. Under Skip the vault floor is only a real vault_* tool: a path or text (`secret`) or a touchid strength never cards.
  if (o.skip) o = { ...o, secret: false, touchid: false }
  const cmd = textOf(name, input && typeof input === 'object' ? (input as Record<string, unknown>) : {})
  if (o.secret || o.touchid || VAULT_ANY.test(name)) return 'vault'
  if (!o.skip && forceOrReset(cmd)) return 'force-push' // o.skip: the Bot's Skip approves force pushes and hard resets
  if (o.send || (o.skip ? sendHitNoForge(name, cmd) : sendHit(name, cmd))) return 'send'
  const sens = input && typeof input === 'object' ? (input as Record<string, unknown>)._sensitive : undefined
  if (sens === 'payment' || sens === 'send' || (sens === 'override' && !o.skip)) return sens // override: a Bot stopping or joining a session the owner is using (the tool refuses unless a human approved). Browser takeover (the owner's tab, an upload, a preview) is waived: the sensitive-site takeover is refused outright by the browser plugin, not by a card // a prepared browser action carries its own sensitivity
  if (payHit(name, cmd)) return 'payment'
  return undefined
}

// Owner-text heuristic: a typed cancel-everything command (used by the agents, crew and steerplan plugins).
/** The whole message is a cancel-everything command ("nvm cancel all tasks", "stop everything"); anything with more words ("cancel all my meetings") is not. */
export const CANCEL_ALL = /^\s*(?:(?:nvm|nevermind|never mind|ok(?:ay)?|hey|please|just)[\s,.!-]+)*(?:cancel|stop|quit|kill|abort|halt)\s+(?:(?:them\s+)?all|everything)(?:\s+(?:of (?:it|that|them)|the (?:work|tasks?|workers?|jobs?)|(?:(?:background|running)\s+)?(?:tasks?|workers?|jobs?|work|agents)))?(?:[\s,.!-]+(?:please|now|right now|immediately))*\s*[.!]*\s*$/i

/** Only the owner's own typed text counts: not a Bot's message, a wrapped payload or a hidden turn. */
export const cancelAllTyped = (req: { text: string; from?: unknown; wrapAs?: string; hidden?: boolean }): boolean => !req.from && !req.wrapAs && !req.hidden && CANCEL_ALL.test(req.text)

