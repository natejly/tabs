import os from 'node:os'
import { query as sdkQuery, type AgentInfo, type McpServerStatus, type ModelInfo, type Options, type Query, type SDKUserMessage, type SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { CodeCaps } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { defaultRow } from './defaultmodel.js'
import { profileEnv } from './profiles.js'
import { assertSafe, buildEnv, env as runnerEnv, isolation, liveQuery, PushQueue, userMcpServers } from './runner.js'
import { save } from './save.js'
import { config, env as clock, originOf, sessions, useGlobalSetup, type Rec } from './store.js'

/**
 * Discovery, not lists: the models, slash commands, agents and MCP servers a session can use come from Claude Code itself.
 * A live SDK session is asked directly (supportedModels / supportedCommands / supportedAgents / mcpServerStatus), its `system/init` fills in names first,
 * and anything else (a live-terminal session, an ended one, the start box) asks an idle query in the folder for its initialize answer: no prompt, no model call.
 */
type Loose = Record<string, unknown>
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export const modelsOf = (ms: readonly ModelInfo[]): CodeCaps['models'] => ms.map((m) => ({ id: m.value, label: m.displayName || m.value, ...(m.description ? { description: m.description } : {}), ...(m.supportedEffortLevels?.length ? { efforts: [...m.supportedEffortLevels] } : {}), ...(m.resolvedModel && m.resolvedModel !== m.value ? { resolved: m.resolvedModel } : {}) }))
export const commandsOf = (cs: readonly SlashCommand[]): CodeCaps['commands'] => cs.map((c) => ({ name: c.name, ...(c.description ? { description: c.description } : {}), ...(c.argumentHint ? { hint: c.argumentHint } : {}) }))
export const agentsOf = (as: readonly AgentInfo[]): CodeCaps['agents'] => as.map((a) => ({ name: a.name, ...(a.description ? { description: a.description } : {}), ...((a as { model?: string }).model ? { model: (a as { model?: string }).model } : {}) }))
export const mcpOf = (v: readonly (McpServerStatus | Loose)[]): CodeCaps['mcp'] => v.map((y) => {
  const x = y as Loose & { serverInfo?: unknown; tools?: unknown[] }
  return { name: String(x.name ?? '?'), status: String(x.status ?? 'unknown'), ...(typeof x.scope === 'string' ? { scope: x.scope } : typeof x.source === 'string' ? { scope: x.source } : {}), ...(typeof x.error === 'string' ? { error: x.error.slice(0, 300) } : {}), ...(Array.isArray(x.tools) ? { tools: x.tools.length } : {}) }
})

/** system/init: names only (descriptions come from the session's answers). */
export function capsFromInit(x: Loose): Partial<CodeCaps> {
  const agents = strs(x.agents)
  const plugins = Array.isArray(x.plugins) ? (x.plugins as Loose[]).map((p) => ({ name: String(p.name ?? '?'), ...(typeof p.path === 'string' ? { path: p.path } : {}), ...(typeof p.version === 'string' ? { version: p.version } : {}) })) : undefined
  return {
    commands: strs(x.slash_commands).map((name) => ({ name })), tools: strs(x.tools), skills: strs(x.skills), mcp: Array.isArray(x.mcp_servers) ? mcpOf(x.mcp_servers as Loose[]) : [],
    ...(agents.length ? { agents: agents.map((name) => ({ name })) } : {}), ...(plugins ? { plugins } : {}),
    ...(typeof x.output_style === 'string' ? { outputStyle: x.output_style } : {}), ...(typeof x.claude_code_version === 'string' ? { version: x.claude_code_version } : {}),
  }
}

/** Merge new answers over what the session already knew; a list Claude Code answered replaces the older one, names from init never erase descriptions. */
export function mergeCaps(old: CodeCaps | undefined, add: Partial<CodeCaps>, from: CodeCaps['from']): CodeCaps {
  const keep = <T extends { name: string; description?: string }>(a?: T[], b?: T[]): T[] | undefined => (b ? b.map((x) => ({ ...a?.find((y) => y.name === x.name), ...x, ...(x.description ? {} : a?.find((y) => y.name === x.name)?.description ? { description: a.find((y) => y.name === x.name)!.description } : {}) })) : a)
  return { ...old, ...add, commands: keep(old?.commands, add.commands), agents: keep(old?.agents, add.agents), from, at: clock.now() }
}

/** Ask a live SDK session what it offers and keep it on the record. Quiet on failure (an old CLI, a closed process). */
export async function discoverLive(ctx: Ctx, s: Rec, q: Partial<Query>): Promise<void> {
  if (typeof q.supportedModels !== 'function' || typeof q.supportedCommands !== 'function') return
  try {
    const [models, commands, agents, mcp] = await Promise.all([q.supportedModels(), q.supportedCommands(), q.supportedAgents?.().catch(() => undefined), q.mcpServerStatus?.().catch(() => undefined)])
    s.caps = mergeCaps(s.caps, { models: defaultRow(ctx, s, modelsOf(models)), commands: commandsOf(commands), ...(agents ? { agents: agentsOf(agents) } : {}), ...(mcp ? { mcp: mcpOf(mcp) } : {}) }, 'session')
    save(ctx, s)
  } catch { /* the session closed first */ }
}

export const PROBE_MS = 10 * 60_000
const PROBE_TIMEOUT_MS = 20_000
const probes = new Map<string, { at: number; p: Promise<CodeCaps>; value?: CodeCaps }>()
/** Forget cached probes (tests, and after the owner changes MCP servers or plugins). */
export const forgetProbes = (): void => probes.clear()

/** The setup a session of that kind loads, so the answer names what it would see: an owner's session reads the owner's own ~/.claude; a Bot's reads the project's unless global setup is on. */
const probeSetup = (ctx: Ctx, owner: boolean, folder?: string, configDir?: string): Partial<Options> => (owner ? { settingSources: ['user', 'project', 'local'], strictMcpConfig: true, mcpServers: userMcpServers(undefined, configDir ?? process.env.CLAUDE_CONFIG_DIR, folder) } : isolation(useGlobalSetup(ctx)))

/** What Claude Code offers in a folder: an idle query's initialize answer and MCP status. Cached 10 minutes per folder, kind and account. */
export function probe(ctx: Ctx, o: { cwd: string; owner: boolean; env?: Record<string, string> }): Promise<CodeCaps> {
  if (process.env.NODE_TEST_CONTEXT !== undefined && runnerEnv.query === sdkQuery) return Promise.reject(new Error('Unit tests never start the real Claude Code')) // a test that wants discovery installs the fake SDK
  const key = `${o.cwd}\0${o.owner}\0${o.env?.CLAUDE_CONFIG_DIR ?? ''}`
  const hit = probes.get(key)
  if (hit && clock.now() - hit.at < PROBE_MS) return hit.p
  const input = new PushQueue<SDKUserMessage>()
  const abort = new AbortController()
  const p = (async (): Promise<CodeCaps> => {
    const cli = runnerEnv.resolveCli(config(ctx).cliPath)
    const options: Options = { cwd: o.cwd, permissionMode: 'default', canUseTool: async () => ({ behavior: 'deny', message: 'Capability probe' }), abortController: abort, ...probeSetup(ctx, o.owner, o.cwd, o.env?.CLAUDE_CONFIG_DIR), env: { ...buildEnv(ctx), ...o.env }, ...(cli ? { pathToClaudeCodeExecutable: cli } : {}) }
    assertSafe(options)
    const q = runnerEnv.query({ prompt: input, options })
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Claude Code did not answer')), PROBE_TIMEOUT_MS); timer.unref() })
      const [init, mcp] = await Promise.race([Promise.all([q.initializationResult(), q.mcpServerStatus().catch(() => undefined)]), late])
      return { models: modelsOf(init.models ?? []), commands: commandsOf(init.commands ?? []), agents: agentsOf(init.agents ?? []), ...(mcp ? { mcp: mcpOf(mcp) } : {}), ...(init.output_style ? { outputStyle: init.output_style } : {}), ...(init.available_output_styles?.length ? { outputStyles: [...init.available_output_styles] } : {}), ...(init.claude_code_version ? { version: init.claude_code_version } : {}), from: 'probe', at: clock.now() }
    } finally { clearTimeout(timer); input.close(); abort.abort(); try { q.close() } catch { /* gone */ } }
  })()
  const entry: { at: number; p: Promise<CodeCaps>; value?: CodeCaps } = { at: clock.now(), p }
  probes.set(key, entry)
  p.then((v) => { entry.value = v }, () => probes.delete(key)) // a failure is not cached: the next ask tries again
  return p
}
/** A finished probe's answer without starting one (a session start checks a model against what the start box was shown). */
export const peekProbe = (cwd: string = os.homedir(), owner = true): CodeCaps | undefined => { const e = probes.get(`${cwd}\0${owner}\0`); return e && clock.now() - e.at < PROBE_MS ? e.value : undefined }

/** What a session can use: the live SDK session's own answers, else its folder's probe (with the session's account and kind). A remote session's own init is all there is. */
export async function capsFor(ctx: Ctx, id: string): Promise<CodeCaps> {
  const live = liveQuery(ctx, id)
  const s = live?.rec ?? sessions(ctx).get(id)
  if (!s) throw new Error('No such session')
  if (live && !live.pty) { await discoverLive(ctx, s, live.query); if (s.caps?.models?.length) return s.caps }
  if (s.remote) return s.caps ?? { from: 'session', at: clock.now() }
  const p = await probe(ctx, { cwd: s.cwd, owner: originOf(s) === 'user' && !s.tainted, env: profileEnv(ctx, s) })
  return { ...p, ...(p.models ? { models: defaultRow(ctx, s, p.models) } : {}), ...(s.caps?.tools?.length ? { tools: s.caps.tools } : {}), ...(s.caps?.skills?.length ? { skills: s.caps.skills } : {}), ...(s.caps?.plugins?.length ? { plugins: s.caps.plugins } : {}) }
}

/** The start box's lists (no session yet): the owner's own setup in that folder, else the home folder. */
export async function folderCaps(ctx: Ctx, cwd = os.homedir()): Promise<CodeCaps> { return probe(ctx, { cwd, owner: true }) }

/** A probe error as the owner reads it. */
export const probeError = (e: unknown): string => `Claude Code could not be asked what it offers: ${errMsg(e).split('\n')[0]!.slice(0, 200)}`
