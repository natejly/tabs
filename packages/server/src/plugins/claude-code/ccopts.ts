import fs from 'node:fs'
import path from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { CODE_CC_MODES, CODE_SETTING_SOURCES, type CodeCcOptions } from '@boathouse/protocol'
import { z } from 'zod'
import { HttpError } from '../../util.js'
import { secretDest } from './secretpaths.js'

/**
 * Per-session Claude Code options (protocol codeClaude.ts CodeCcOptions): validated here, then mapped to the SDK's Options (`sdkCcOptions`) and to the live terminal's argv (`ccArgs`).
 * The owner may set any of them. A Bot may set only the ones that narrow what a session can do (`BOT_OK`): it never widens tools, adds code (plugins, MCP, settings),
 * changes the system prompt or reaches folders and env the owner did not give it.
 */
const NAME = /^[\w.:[\]/@-]{1,100}$/
const RULE = z.string().trim().min(1).max(200).regex(/^[^\n\r\0]+$/)
const abs = z.string().trim().min(1).max(1000).refine((p) => path.isAbsolute(p), 'must be an absolute path')
export const CcOptionsSchema = z.object({
  mode: z.enum(CODE_CC_MODES).optional(),
  thinking: z.object({ type: z.enum(['adaptive', 'enabled', 'disabled']), budgetTokens: z.number().int().min(1024).max(128_000).optional() }).strict().optional(),
  fallbackModel: z.string().regex(NAME).optional(),
  tools: z.array(z.string().regex(/^[\w-]{1,64}$/)).max(60).optional(),
  disallowedTools: z.array(RULE).max(50).optional(),
  systemPrompt: z.object({ mode: z.enum(['append', 'replace']), text: z.string().trim().min(1).max(20_000) }).strict().optional(),
  agent: z.string().regex(/^[\w.-]{1,64}$/).optional(),
  settingSources: z.array(z.enum(CODE_SETTING_SOURCES)).max(3).optional(),
  addDirs: z.array(abs).max(10).optional(),
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/), z.string().max(4000).regex(/^[^\0]*$/)).optional(),
  maxTurns: z.number().int().min(1).max(1000).optional(),
  maxBudgetUsd: z.number().min(0).max(1000).optional(),
  debug: z.boolean().optional(), sandbox: z.boolean().optional(), bare: z.boolean().optional(), restricted: z.boolean().optional(), safeMode: z.boolean().optional(),
  disableSlashCommands: z.boolean().optional(), brief: z.boolean().optional(), strictMcp: z.boolean().optional(), promptSuggestions: z.boolean().optional(), forwardSubagentText: z.boolean().optional(), continueLatest: z.boolean().optional(),
  pluginDirs: z.array(abs).max(10).optional(),
  outputStyle: z.string().regex(/^[\w .-]{1,60}$/).optional(),
  mcpConfig: abs.optional(),
  settings: abs.optional(),
  autocompact: z.union([z.literal('auto'), z.number().int().min(1000).max(2_000_000)]).optional(),
}).strict()

/** What a Bot may set: each only narrows (fewer tools, more denies, a cap, a mode that asks more), never adds code, folders, env or prompt text. */
export const BOT_OK = new Set<keyof CodeCcOptions>(['mode', 'thinking', 'fallbackModel', 'tools', 'disallowedTools', 'maxTurns', 'maxBudgetUsd', 'sandbox', 'restricted', 'safeMode', 'disableSlashCommands', 'outputStyle', 'forwardSubagentText', 'autocompact'])
/** Env names that would reach credentials or steer Tabs's own wiring: the owner puts secrets in the vault, not in a session's env. */
const ENV_REFUSED = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION)/
const ENV_RESERVED = /^(BOATHOUSE_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_DISABLE_BACKGROUND_TASKS$|ANTHROPIC_|PATH$|HOME$|NODE_OPTIONS$|LD_|DYLD_)/

/** Parse and check options for a session start (or a stored default). `who` decides which ones are allowed; paths must exist and stay out of the secret folders. */
export function validateCc(raw: unknown, who: 'owner' | 'bot', dataRoot?: string): CodeCcOptions | undefined {
  if (raw === undefined || raw === null) return undefined
  const p = CcOptionsSchema.safeParse(raw)
  if (!p.success) throw new HttpError(400, `Claude Code options: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  const o = p.data as CodeCcOptions
  const keys = (Object.keys(o) as (keyof CodeCcOptions)[]).filter((k) => o[k] !== undefined)
  if (who === 'bot') {
    const bad = keys.filter((k) => !BOT_OK.has(k))
    if (bad.length) throw new HttpError(400, `Only the owner can set ${bad.join(', ')} for a session`)
    if (o.mode === 'acceptEdits') throw new HttpError(400, 'Only the owner can let Claude Code accept edits on its own')
  }
  for (const [k] of Object.entries(o.env ?? {})) if (ENV_REFUSED.test(k) || ENV_RESERVED.test(k)) throw new HttpError(400, `Environment variable ${k} is not allowed: put secrets in the vault, and Tabs's own variables are its own`)
  const exists = (p: string, dir: boolean, what: string): void => {
    const st = fs.statSync(p, { throwIfNoEntry: false })
    if (!st || (dir ? !st.isDirectory() : !st.isFile())) throw new HttpError(400, `${what} not found: ${p}`)
    const secret = secretDest(dataRoot, p)
    if (secret) throw new HttpError(400, `${what} is in a folder that holds credentials (${secret})`)
  }
  for (const d of o.addDirs ?? []) exists(d, true, 'Folder')
  for (const d of o.pluginDirs ?? []) { const st = fs.statSync(d, { throwIfNoEntry: false }); if (!st || !(st.isDirectory() || (st.isFile() && d.endsWith('.zip')))) throw new HttpError(400, `Plugin not found: ${d}`); if (secretDest(dataRoot, d)) throw new HttpError(400, `Plugin is in a folder that holds credentials: ${d}`) }
  for (const [k, what] of [['mcpConfig', 'MCP config'], ['settings', 'Settings file']] as const) {
    const f = o[k]
    if (!f) continue
    exists(f, false, what)
    if (fs.statSync(f).size > 1_000_000) throw new HttpError(400, `${what} is over 1 MB`)
    try { JSON.parse(fs.readFileSync(f, 'utf8')) } catch { throw new HttpError(400, `${what} is not valid JSON: ${f}`) }
  }
  if (o.settings && settingsGrantBypass(JSON.parse(fs.readFileSync(o.settings, 'utf8')))) throw new HttpError(400, 'That settings file turns on bypassPermissions or auto mode, which Tabs never runs')
  return keys.length ? o : undefined
}

/** A settings object that would switch Claude Code to a mode that approves without Tabs's gate. */
export const settingsGrantBypass = (j: unknown): boolean => {
  const perm = (j && typeof j === 'object' ? (j as { permissions?: { defaultMode?: unknown; disableBypassPermissionsMode?: unknown } }).permissions : undefined)
  return perm?.defaultMode === 'bypassPermissions' || perm?.defaultMode === 'auto'
}

/** Options that need the SDK path: the live terminal's approvals come through hooks, which `--bare` skips; continuing the latest conversation is a one-off SDK resume. */
export function ccForcesSdk(cc?: CodeCcOptions): string | undefined {
  if (cc?.bare) return 'bare mode skips the hooks the live terminal needs for approvals'
  if (cc?.continueLatest) return 'continuing the latest conversation starts on the SDK path'
  return undefined
}

const readJson = (f: string): Record<string, unknown> => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')) as unknown; return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {} } catch { return {} } }
/** The MCP servers an owner's config file names (`{"mcpServers": {...}}`, the CLI's --mcp-config shape). */
export const mcpServersOf = (f: string): NonNullable<Options['mcpServers']> => { const m = readJson(f).mcpServers; return m && typeof m === 'object' && !Array.isArray(m) ? (m as NonNullable<Options['mcpServers']>) : {} }

/** Settings keys the options add on top of the owner's settings file (sandbox, output style). */
export function ccSettings(cc: CodeCcOptions | undefined): Record<string, unknown> | undefined {
  if (!cc) return undefined
  const base = cc.settings ? readJson(cc.settings) : {}
  const out = { ...base, ...(cc.sandbox ? { sandbox: { ...(base.sandbox as object | undefined), enabled: true } } : {}), ...(cc.outputStyle ? { outputStyle: cc.outputStyle } : {}) }
  return Object.keys(out).length ? out : undefined
}

/** Boolean flags with no SDK option of their own: passed as extraArgs (SDK) or argv (terminal). */
const FLAG_ARGS: [keyof CodeCcOptions, string][] = [['bare', 'bare'], ['restricted', 'restricted'], ['safeMode', 'safe-mode'], ['disableSlashCommands', 'disable-slash-commands'], ['brief', 'brief']]
/** extraArgs keys Tabs itself may pass to the CLI: anything else (a bypass flag above all) is refused by assertSafe. */
export const EXTRA_ARGS_OK = new Set(['mcp-config', 'bare', 'restricted', 'safe-mode', 'disable-slash-commands', 'brief', 'autocompact', 'debug-file'])

/** SDK Options for the session's own choices, merged over what the runner built. `base` is the runner's Options (its systemPrompt, disallowedTools, env, mcpServers, extraArgs). */
export function sdkCcOptions(cc: CodeCcOptions | undefined, base: Options, o: { debugFile?: string; first: boolean }): Partial<Options> {
  if (!cc) return {}
  const extra: Record<string, string | null> = { ...(base.extraArgs ?? {}) }
  for (const [k, flag] of FLAG_ARGS) if (cc[k]) extra[flag] = null
  if (cc.autocompact !== undefined) extra.autocompact = String(cc.autocompact)
  const preset = base.systemPrompt && typeof base.systemPrompt === 'object' && !Array.isArray(base.systemPrompt) && base.systemPrompt.type === 'preset' ? base.systemPrompt : undefined
  const sys = cc.systemPrompt?.mode === 'replace' ? cc.systemPrompt.text
    : cc.systemPrompt ? { type: 'preset' as const, preset: 'claude_code' as const, append: [preset?.append, cc.systemPrompt.text].filter(Boolean).join('\n\n') } : undefined
  const settings = ccSettings(cc)
  const servers = cc.mcpConfig ? { ...(base.mcpServers ?? {}), ...mcpServersOf(cc.mcpConfig) } : undefined
  return {
    ...(cc.mode ? { permissionMode: cc.mode } : {}),
    ...(cc.thinking ? { thinking: cc.thinking.type === 'enabled' ? { type: 'enabled' as const, ...(cc.thinking.budgetTokens ? { budgetTokens: cc.thinking.budgetTokens } : {}) } : { type: cc.thinking.type } } : {}),
    ...(cc.fallbackModel ? { fallbackModel: cc.fallbackModel } : {}),
    ...(cc.tools ? { tools: cc.tools } : {}),
    ...(cc.disallowedTools?.length ? { disallowedTools: [...(base.disallowedTools ?? []), ...cc.disallowedTools] } : {}),
    ...(sys ? { systemPrompt: sys } : {}),
    ...(cc.agent ? { agent: cc.agent } : {}),
    ...(cc.settingSources ? { settingSources: cc.settingSources } : {}),
    ...(cc.addDirs?.length ? { additionalDirectories: [...new Set([...(base.additionalDirectories ?? []), ...cc.addDirs])] } : {}),
    ...(cc.env ? { env: { ...base.env, ...cc.env } } : {}),
    ...(cc.maxTurns ? { maxTurns: cc.maxTurns } : {}),
    ...(cc.debug ? { debug: true, ...(o.debugFile ? { debugFile: o.debugFile } : {}) } : {}),
    ...(settings ? { settings: settings as Options['settings'] } : {}),
    ...(cc.pluginDirs?.length ? { plugins: cc.pluginDirs.map((p) => ({ type: 'local' as const, path: p })) } : {}),
    ...(servers ? { mcpServers: servers } : {}),
    ...(cc.strictMcp ? { strictMcpConfig: true } : {}),
    ...(cc.promptSuggestions ? { promptSuggestions: true } : {}),
    ...(cc.forwardSubagentText ? { forwardSubagentText: true } : {}),
    ...(cc.continueLatest && o.first ? { continue: true, forkSession: true } : {}),
    ...(Object.keys(extra).length ? { extraArgs: extra } : {}),
  }
}

/**
 * Live-terminal argv for the same choices (the runner adds its own flags first). The terminal's approvals ride Tabs's --settings hooks, so the owner's settings file,
 * the sandbox and the output style are merged into that file by the runner (`ccSettings`), not passed as a second --settings.
 */
export function ccArgs(cc: CodeCcOptions | undefined, o: { debugFile?: string; plain: boolean; cardHint: string }): string[] {
  if (!cc) return []
  const a: string[] = []
  if (cc.fallbackModel) a.push('--fallback-model', cc.fallbackModel)
  if (cc.tools) a.push('--tools', cc.tools.join(','))
  if (cc.systemPrompt?.mode === 'replace') a.push('--system-prompt', cc.systemPrompt.text)
  else if (cc.systemPrompt) a.push('--append-system-prompt', [o.plain ? '' : o.cardHint, cc.systemPrompt.text].filter(Boolean).join('\n\n'))
  if (cc.agent) a.push('--agent', cc.agent)
  if (cc.settingSources) a.push('--setting-sources', cc.settingSources.join(','))
  for (const d of cc.addDirs ?? []) a.push('--add-dir', d)
  if (cc.debug) a.push('--debug', ...(o.debugFile ? ['--debug-file', o.debugFile] : []))
  for (const [k, flag] of FLAG_ARGS) if (cc[k]) a.push(`--${flag}`)
  for (const p of cc.pluginDirs ?? []) a.push('--plugin-dir', p)
  if (cc.mcpConfig) a.push('--mcp-config', cc.mcpConfig)
  if (cc.strictMcp) a.push('--strict-mcp-config')
  if (cc.promptSuggestions) a.push('--prompt-suggestions')
  if (cc.autocompact !== undefined) a.push('--autocompact', String(cc.autocompact))
  return a
}

/** The plain-words list of what a session's options change, for its Details and the start card. */
export function ccSummary(cc: CodeCcOptions | undefined): string[] {
  if (!cc) return []
  const out: string[] = []
  if (cc.mode && cc.mode !== 'default') out.push(`mode ${cc.mode}`)
  if (cc.thinking) out.push(`thinking ${cc.thinking.type}${cc.thinking.budgetTokens ? ` (${cc.thinking.budgetTokens} tokens)` : ''}`)
  if (cc.fallbackModel) out.push(`fallback model ${cc.fallbackModel}`)
  if (cc.tools) out.push(cc.tools.length ? `tools ${cc.tools.join(', ')}` : 'no built-in tools')
  if (cc.disallowedTools?.length) out.push(`also denied ${cc.disallowedTools.join(', ')}`)
  if (cc.systemPrompt) out.push(cc.systemPrompt.mode === 'replace' ? 'own system prompt' : 'system prompt addition')
  if (cc.agent) out.push(`agent ${cc.agent}`)
  if (cc.settingSources) out.push(`settings from ${cc.settingSources.join(', ') || 'none'}`)
  if (cc.addDirs?.length) out.push(`extra folders ${cc.addDirs.join(', ')}`)
  if (cc.env && Object.keys(cc.env).length) out.push(`env ${Object.keys(cc.env).join(', ')}`)
  if (cc.maxTurns) out.push(`at most ${cc.maxTurns} turns`)
  if (cc.maxBudgetUsd) out.push(`budget $${cc.maxBudgetUsd}`)
  for (const [k, label] of [['debug', 'debug log'], ['sandbox', 'sandbox'], ['bare', 'bare'], ['restricted', 'restricted'], ['safeMode', 'safe mode'], ['disableSlashCommands', 'no slash commands'], ['brief', 'brief'], ['strictMcp', 'only listed MCP servers'], ['promptSuggestions', 'prompt suggestions'], ['forwardSubagentText', 'subagent text'], ['continueLatest', 'continues the latest conversation']] as const) if (cc[k]) out.push(label)
  if (cc.pluginDirs?.length) out.push(`plugins ${cc.pluginDirs.map((p) => path.basename(p)).join(', ')}`)
  if (cc.outputStyle) out.push(`output style ${cc.outputStyle}`)
  if (cc.mcpConfig) out.push(`MCP config ${path.basename(cc.mcpConfig)}`)
  if (cc.settings) out.push(`settings ${path.basename(cc.settings)}`)
  if (cc.autocompact !== undefined) out.push(`autocompact ${cc.autocompact}`)
  return out
}
