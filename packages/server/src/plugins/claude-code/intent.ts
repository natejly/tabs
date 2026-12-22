import { CODE_ENGINES, CODE_ENGINE_LABELS, type CodeEngineId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { joinable, visibleTo } from './control.js'
import { CLAUDE_ID, isClaudeModel } from './claudemodel.js'
import { catalogModel } from '../../providers/modelcatalog.js'
import { originOf, type Rec } from './store.js'

/** The owner's words for how a session should run, mapped to values the engines know. Nothing here throws: a word we do not know falls back to the default with one line saying so. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export interface Intent { engine?: CodeEngineId; model?: string; effort?: Effort; notes: string[] }

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9. ]+/g, ' ').replace(/\s+/g, ' ').trim()
const has = (w: string, re: RegExp): boolean => re.test(w)

/** Words for the other agents (plugins/acp-engine presets). The word is kept as the session's agent name; the plugin matches it to what the owner configured. "codex", "grok", "cursor" and "opencode" alone stay the native engines (OpenCode alone has no native engine now: say "opencode acp"). */
const ACP_WORDS: [RegExp, string][] = [[/\bgemini\b/, 'gemini'], [/\bkiro\b/, 'kiro'], [/\bopen ?code\b/, 'opencode'], [/\bother agents?\b|^acp$/, 'acp']]
const acpWord = (w: string): string | undefined => ACP_WORDS.find(([re]) => re.test(w))?.[1]

const mapEngine = (w: string): CodeEngineId | undefined =>
  has(w, /\bcursor sdk\b|\bgrok build\b/) ? 'cursor' // the SDK engine (plugins/cursor-engine); checked before the bare words below
  : has(w, /\bcursor\b/) ? 'cursor-cli' // "cursor", "cursor cli", "cursor agent", "cursor-agent" (the hyphen is a space after norm)
  : has(w, /\bgrok\b/) ? 'grok' // the `grok` CLI; never cursor (a Cursor session can pick a grok model by its own id)
  : has(w, /\bcodex\b|\bopenai\b|\bchatgpt\b|\bgpt\b/) ? 'codex'
  : has(w, /\bclaude\b|\banthropic\b|^cc$/) ? 'claude-code'
  : undefined

/** Thinking effort in plain words. `undefined` = say nothing (the engine's own default). */
const mapEffort = (w: string): Effort | 'default' | undefined =>
  has(w, /\b(max|maximum|ultra\w*|all out|no holds barred)\b/) ? 'max'
  : has(w, /\b(x ?high|extra high|extra hard)\b/) ? 'xhigh'
  : has(w, /\b(high|hard|harder|hardest|deep|deeply|thorough\w*|careful\w*|think more|go hard|ponder)\b/) ? 'high'
  : has(w, /\b(low|quick|quickly|fast|light|lightweight|cheap|minimal|no thinking)\b/) ? 'low'
  : has(w, /\b(medium|normal|default|standard|regular)\b/) ? 'default'
  : undefined

const ALIAS = /^(opus|sonnet|haiku|fable|best|default)$/
const MODEL_ID = /^[\w.:/#-]{2,80}$/
export { isClaudeModel }
/** Claude Code's "fable" alias can trail the newest Fable, so a named version becomes its full id ("fable 5.2" -> claude-fable-5-2). */
const fableId = (m: string): string | undefined => { const v = /\b(fable|mythos)-?(\d{1,2})(?:[.-](\d{1,2}))?\b/.exec(m); return v ? `claude-${v[1]}-${v[2]}${v[3] ? `-${v[3]}` : ''}` : /\bfable\b/.test(m) ? 'fable' : undefined }

/** A model word for the engine it will run on. Claude Code takes an alias (opus, sonnet, haiku) or a full claude-* id; the other engines take their own `provider/model` ids and fall back to their own default on anything they cannot list. */
function mapModel(w: string | undefined, engine: CodeEngineId, notes: string[]): string | undefined {
  const raw = w?.trim()
  if (!raw) return
  const m = norm(raw).replace(/ /g, '-')
  const alias = m.match(/\b(opus|sonnet|haiku)\b/)?.[1]
  if (engine === 'claude-code') {
    if (CLAUDE_ID.test(raw)) return raw
    const fable = fableId(m)
    if (fable) return fable
    // A named version the live list holds ("opus 5.5" once a newer Opus exists) is that model, not the family's newest.
    const v = /\b(opus|sonnet|haiku)-(\d{1,2})(?:[.-](\d{1,2}))?\b/.exec(m)
    const exact = v ? catalogModel(`claude-${v[1]}-${v[2]}${v[3] ? `-${v[3]}` : ''}`)?.id : undefined
    if (exact) return exact
    if (alias) return alias
    if (m === 'default' || m === 'best') return
    notes.push(`I did not know the model "${raw.slice(0, 40)}", so it uses the default.`)
    return
  }
  if (ALIAS.test(m) || (alias && !raw.includes('/'))) { notes.push(`${CODE_ENGINE_LABELS[engine]} picks its own model; "${raw.slice(0, 40)}" is a Claude model.`); return }
  if (MODEL_ID.test(raw)) return raw
  notes.push(`I did not know the model "${raw.slice(0, 40)}", so it uses the default.`)
}

export function readIntent(i: { engine?: string; model?: string; effort?: string }, fallback: CodeEngineId): Intent {
  const notes: string[] = []
  let engine: CodeEngineId | undefined
  let agent: string | undefined
  const e = i.engine ? norm(i.engine) : ''
  if (e && !/^(default|any|whatever|auto)$/.test(e)) {
    const a = acpWord(e)
    if (a) { engine = 'acp'; agent = a } else engine = mapEngine(e)
    if (!engine) notes.push(`I did not know the engine "${e.slice(0, 40)}" (${CODE_ENGINES.map((x) => CODE_ENGINE_LABELS[x]).join(', ')}), so it uses the default.`)
  }
  const on = engine ?? fallback
  let effort: Effort | undefined
  if (i.effort?.trim()) {
    const f = mapEffort(norm(i.effort))
    if (f === undefined) notes.push(`I did not know the effort "${i.effort.trim().slice(0, 40)}", so it uses the default.`)
    else if (f !== 'default') {
      if (on === 'claude-code') effort = f
      else notes.push(`${CODE_ENGINE_LABELS[on]} has no effort setting, so "${i.effort.trim().slice(0, 40)}" is ignored.`)
    }
  }
  // An other-agent session records the agent's name in `model` (it picks its own model); a Claude or provider model word has no meaning there.
  if (on === 'acp' && i.model?.trim()) notes.push(`Other agents pick their own model, so "${i.model.trim().slice(0, 40)}" is ignored.`)
  const model = on === 'acp' ? (agent && agent !== 'acp' ? agent : undefined) : mapModel(i.model, on, notes)
  return { ...(engine ? { engine } : {}), ...(effort ? { effort } : {}), ...(model ? { model } : {}), notes }
}

/** A follow-up names its session in words: an id, or any part of its title, repo, branch or engine. With no words it is the one live session, else (none live) the latest one. */
export function pickSession(ctx: Ctx, agentId: string, words: string | undefined, o: { live?: boolean; /** Count a sleeping (stale-suspended) session as running: it is resumable, not ended. */ sleeping?: boolean; pool?: Rec[] } = {}): { s: Rec } | { ask: string } {
  const up = (s: Rec): boolean => !!s.live || (o.sleeping === true && !!s.sleepingAt && s.state !== 'stopped' && s.state !== 'failed')
  const all = (o.pool ?? visibleTo(ctx, agentId)).filter((s) => !s.discardedAt).sort((a, b) => b.createdAt - a.createdAt)
  const w = words?.trim()
  const one = (xs: Rec[]): { s: Rec } | undefined => (xs.length === 1 ? { s: xs[0]! } : undefined)
  const list = (xs: Rec[]): string => xs.slice(0, 6).map((s) => `${s.id} "${s.title}" (${s.repoId}, ${engineLabel(s)}, ${s.state})`).join('; ')
  // Owner-started sessions the Bot is not part of (never another Bot's): named (id, title, state only) so it can use code join instead of calling them dead. Never returned as a pick.
  const apart = (match: (s: Rec) => boolean): string => (o.pool ? [] : joinable(ctx, agentId).filter((s) => originOf(s) === 'user' && match(s))).sort((a, b) => b.createdAt - a.createdAt).slice(0, 3).map((s) => `${s.id} "${s.title}" (${s.repoId}, ${engineLabel(s)}, ${s.state})`).join('; ')
  const joinHint = (l: string): string => (l ? ` ${JOIN_NOTE(l)}` : '')
  if (w) {
    const exact = all.find((s) => s.id === w)
    if (exact) return { s: exact }
    // The Bot quotes the short id (8 hex) it saw in a card or list; 5 of 8 code/code_status failures were such a prefix, even though the error then listed that session.
    const byId = /^[0-9a-f][0-9a-f-]{5,}$/i.test(w) ? all.filter((s) => s.id.toLowerCase().startsWith(w.toLowerCase())) : []
    if (byId.length === 1) return { s: byId[0]! }
    const q = norm(w)
    const fits = (s: Rec): boolean => norm(`${s.title} ${s.repoId} ${s.branch ?? ''} ${engineLabel(s)}`).includes(q) || q.split(' ').filter((x) => x.length > 2).every((x) => norm(`${s.title} ${s.repoId} ${s.branch ?? ''}`).includes(x))
    const hit = all.filter(fits)
    const live = hit.filter(up)
    const r = one(hit) ?? one(live)
    if (r) return r
    return { ask: hit.length ? `"${w}" fits more than one session: ${list(hit)}. Ask the owner in plain words which one.` : `No session matches "${w}". ${all.length ? `Sessions: ${list(all)}.` : 'There are none.'}${hit.length ? '' : joinHint(apart(fits))}` }
  }
  const live = all.filter(up)
  if (live.length === 1) return { s: live[0]! }
  if (live.length > 1) return { ask: `${live.length} sessions are running: ${list(live)}. Ask the owner in plain words which one they mean.` }
  const away = joinHint(apart((s) => !!s.live))
  if (o.live) return { ask: `No session is running.${away}` }
  const last = all[0]
  return last ? { s: last } : { ask: `There are no coding sessions yet.${away}` }
}
export const JOIN_USE = 'To read or message it, use code with action "join" and that id; the owner approves it on a card.'
const JOIN_NOTE = (l: string): string => `It fits a session you are not part of: ${l}. ${JOIN_USE}`
const engineLabel = (s: Rec): string => CODE_ENGINE_LABELS[s.engine ?? 'claude-code']

/** "continue this on codex", "switch it to cursor with gpt-5.5", "carry on in claude opus": the engine and model words of a switch, for readIntent. undefined when the words are not a switch to a known engine. */
export function switchPhrase(text: string): { engine: string; model?: string } | undefined {
  const w = text.toLowerCase().replace(/\s+/g, ' ').trim() // not norm(): a model id keeps its dots and dashes
  const m = /\b(?:continue|carry on|pick (?:this|it) up|switch|move|hand ?off|hand over|go|run)\b(?: (?:this|it|that|the session|the work|over|again))* (?:on|to|in|onto|with|using) (.+)$/.exec(w)
  if (!m) return undefined
  const [eng, ...tail] = m[1]!.split(/ (?:with|using|and use|model) /)
  const engine = eng!.trim()
  if (!readIntent({ engine }, 'claude-code').engine) return undefined
  const model = tail.join(' ').trim()
  return { engine, ...(model ? { model } : {}) }
}

/** "Try this in a scratch folder": the owner wants a throwaway folder with no project. True when `repo` is the word itself (scratch, a scratch folder, no project, throwaway), or when no repo was named and the brief says so in as many words. A named repo, a resume or an explicit worktree always wins: the words never turn a real repo into scratch. */
const SCRATCH_REPO_WORD = /^(a |the |my )?(new )?(scratch|throwaway|temp|temporary)( (folder|dir|directory|space|session|project|repo))?$|^no project$|^without a project$/
const SCRATCH_PHRASE = /\b(in|into|use|using|start|open|make|create)( a| an| the| my)?( new| fresh)? (scratch|throwaway) (folder|dir|directory|space|session|project)\b|\bscratch (folder|dir|directory|space|session)\b[^.\n]{0,20}\bno project\b|\b(with|using|in) no project\b|\bwithout a project\b/
export function wantsScratch(i: { repo?: string; text?: string; resume?: string; worktree?: string }): boolean {
  if (i.resume?.trim() || (i.worktree?.trim() && i.worktree.trim() !== 'new')) return false
  const repo = i.repo?.trim()
  if (repo) return SCRATCH_REPO_WORD.test(norm(repo))
  return SCRATCH_PHRASE.test(norm(i.text ?? ''))
}
