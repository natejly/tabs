import type { Ctx } from '../../ctx.js'
import { alwaysHuman } from '../../gateapi.js'
import { getSites } from '../web/gate.js'
import { dangerous, surfaceFor } from './perms.js'
import { classify, outbound, policyInput, webLeak } from './policy.js'
import { skipOn } from './startmode.js'
import type { Rec } from './store.js'

const PATHY = /^(\/|~|\$HOME)|\/\.(ssh|aws|cursor|codex|claude|boathouse)/
/**
 * A path token inside prose: `/x`, `~/x`, `$HOME/x`, `${VAR}/x`, `$VAR/x`, at the start of the text or after whitespace, a quote, a backtick or one of `([=,`.
 * It runs to the next whitespace or quote. A leading or trailing backtick or sentence punctuation belongs to the prose (markdown code spans, "see /etc/hosts."), not to the path; a `$`, `${..}` or backtick inside it does.
 */
const PATH_TOKEN = /(?:^|[\s"'`(\[=,])((?:\/|~\/|\$HOME\/|\$\{[^}\s]*\}\/|\$[A-Za-z_]\w*\/)[^\s"']*)/g
const tidy = (t: string): string => t.replace(/[`.,;:!?)\]}>]+$/, '')
/** Path tokens of a longer text (a prompt, a message): only these are judged, never the whole text. */
export function pathTokens(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PATH_TOKEN)) { const t = tidy(m[1]!); if (t) out.push(t) }
  return out
}
/**
 * What one string value contributes to the path check. One path (no whitespace) is judged whole. A longer text is prose: its path tokens are judged one by one, so a backtick or `$` in the prose
 * (markdown, LaTeX, shell snippets in a prompt) does not read as "a shell variable inside a path". A text that starts like a path may be a path with spaces in it: it is judged whole too, unless it holds a backtick
 * or `$` (then only its tokens count, and a token that has one still asks).
 */
function pathCandidates(v: string): string[] {
  if (!PATHY.test(v)) return /\s/.test(v) ? pathTokens(v) : []
  if (!/\s/.test(v)) return [v]
  const whole = /^(\/|~|\$HOME)/.test(v) && !/[\r\n`$]/.test(v) && v.length <= 1000
  return [...(whole ? [v] : []), ...pathTokens(v)]
}
/** An argument name that holds a path (path, filePath, target_file, targetDirectories, workingDirectory, cwd): the end of the name says so. fileText, prompt, description and query do not end like that. */
const PATH_ARG = /(path|paths|file|files|dir|dirs|directory|directories|folder|folders|cwd|uri|uris)$/i
/**
 * The paths a CLI's own tool call (Cursor's task, semSearch, readLints, ...) names, for the Read check: only arguments whose name says path, one level of nesting down, each judged whole.
 * The rest is prose written for the model (a subagent's prompt, a query, a plan). A path or a $VAR mentioned in it is not a file access, and judging it killed a 17 minute Cursor turn whose subagent
 * prompt only quoted "$THESIS/main.tex". What the subagent itself reads or writes is not in this call.
 */
export function ownToolPaths(input: Record<string, unknown>): string[] {
  const out: string[] = []
  const add = (v: unknown): void => { if (typeof v === 'string' && v) out.push(...(/\s/.test(v) ? pathCandidates(v) : [v])) } // a named path is judged whole, whatever it looks like
  const walk = (o: Record<string, unknown>, depth: number): void => {
    for (const [k, v] of Object.entries(o)) {
      if (PATH_ARG.test(k)) { if (Array.isArray(v)) v.forEach(add); else add(v) }
      else if (depth < 1 && v && typeof v === 'object' && !Array.isArray(v)) walk(v as Record<string, unknown>, depth + 1)
    }
  }
  walk(input, 0)
  return out
}

/** The engines whose parser names the CLI's own, unmapped tools `mcp__<cli>__<name>`: only that engine's own prefix passes. Every other mcp__ tool is one Tabs does not know. */
const OWN_TOOLS: Record<string, string> = { 'cursor-cli': 'mcp__cursor__', grok: 'mcp__grok__' }

/**
 * Review and Act let calls run without a card, but some calls always need the owner (the same floors the approval gate keeps). When an agent ran one of those
 * without asking, return why in plain words; undefined = the policy would have let it run unasked anyway. Fails closed: if the check itself breaks, say so.
 */
export function needsHuman(ctx: Ctx, rec: Rec, toolName: string, input: Record<string, unknown>): string | undefined {
  try {
    if (toolName.startsWith('mcp__')) {
      if (!OWN_TOOLS[rec.engine ?? ''] || !toolName.startsWith(OWN_TOOLS[rec.engine ?? '']!)) return 'it is a tool Tabs does not know'
      // The CLI's own tools (the parsers name unmapped kinds mcp__cursor__* and mcp__grok__*): judge the paths the call names as a Read, then fall through
      for (const p of ownToolPaths(input)) {
        const r = classify(policyInput(ctx, rec, 'Read', { file_path: p }))
        if (r.r === 'deny') return `a rule blocks it (${r.why})`
        if (r.r === 'ask') return `a rule asks for it (${r.why})`
      }
    }
    if (!skipOn(ctx, rec) && dangerous(toolName, input)) return 'it is a force push or hard reset, which needs your approval' // Skip approves those
    const pi = policyInput(ctx, rec, toolName, input)
    const rule = classify(pi)
    if (rule.r === 'deny') return `a rule blocks it (${rule.why})`
    if (alwaysHuman(surfaceFor(toolName) === 'outbound' ? 'outbound' : 'box_shell', `claude_code.${toolName}`, input)) return 'it sends, pays or deletes, which always needs your approval'
    if (rec.tainted && (toolName === 'Bash' || outbound(pi) || webLeak(pi, getSites(ctx)))) return 'this session read outside content, so shell and web calls need your approval'
    if (rule.r === 'ask') return `a rule asks for it (${rule.why})`
    return undefined
  } catch {
    return 'its safety rules could not be checked'
  }
}
