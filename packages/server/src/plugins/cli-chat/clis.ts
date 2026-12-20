import fs from 'node:fs'
import path from 'node:path'
import { ConfigError } from '../../claude.js'
import type { CliChatProvider } from '../../providers/models.js'
import { buildArgs, cannotRunReadOnly } from '../cursor-cli/args.js'
import { cursorEnv, helpFlags, NOT_INSTALLED as CURSOR_MISSING, resolveCursor } from '../cursor-cli/cli.js'
import { grokEnv, NOT_INSTALLED as GROK_MISSING, resolveGrok } from '../grok-cli/cli.js'

/** What differs between the CLIs; everything else (the turn, the MCP round trip, failures) is one client. */
export interface ChatCli {
  id: CliChatProvider
  name: string
  /** The sentences a failed turn stores: one line, at most 160 characters, no "error" (the app hides those as "Something went wrong."). */
  signedOut: string
  limit: string
  missing: string
  bin(): string | undefined
  /** The owner's own login (HOME, GROK_HOME ...), minus every key, token and secret. */
  env(): Record<string, string>
  /** argv after the binary. `model` is the CLI's own id ('' = the CLI's default); the prompt follows `--`. */
  argv(bin: string, o: { model: string; prompt: string; cwd: string; mcp: boolean }): Promise<string[]>
  /** Files the CLI reads from its working folder: the Tabs MCP host (when `mcp`) and what it may and may not do. */
  files(cwd: string, mcp?: { url: string; token: string }): void
}

/** The name of the MCP server the CLI sees. */
export const SERVER = 'tabs'
const write = (file: string, body: unknown): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 }) }
const server = (m: { url: string; token: string }) => ({ mcpServers: { [SERVER]: { type: 'http', url: m.url, headers: { Authorization: `Bearer ${m.token}` } } } })
/** A model id goes after `--model`: plain characters, never something that reads as a flag. */
const MODEL = /^[A-Za-z0-9][\w.:/#-]{0,99}$/
const pick = (id: string, none: string, name: string): string => {
  if (!id || id === none) return ''
  if (!MODEL.test(id)) throw new ConfigError(`${name} has no model called that. Pick another model.`)
  return id
}

/**
 * `cursor-agent -p --output-format stream-json --mode ask`: the CLI has no tool allowlist flag, so ask mode (read-only) is the floor, and the project's `.cursor/cli.json` denies shell, writes and reads outright
 * while allowing only the Tabs MCP server (checked on 2026.12.02: without that allow an MCP call is "rejected by the user" in print mode). The working folder is a temp dir, never the owner's repo.
 */
export const cursorChat: ChatCli = {
  id: 'cursor',
  name: 'Cursor',
  signedOut: 'Cursor is not signed in. Run cursor-agent login in Terminal.',
  limit: 'Cursor usage limit reached.',
  missing: CURSOR_MISSING,
  bin: () => resolveCursor(),
  env: () => cursorEnv(process.env),
  async argv(bin, o) {
    const help = await helpFlags(bin, process.env)
    if (cannotRunReadOnly(help, 'ask')) throw new ConfigError('This Cursor cannot run read-only. Update it with cursor-agent update in Terminal.')
    const model = pick(o.model, 'auto', 'Cursor')
    const a = buildArgs({ prompt: o.prompt, ...(model ? { model } : {}), access: 'ask', help, cwd: o.cwd })
    if (o.mcp && help?.approveMcps !== false) a.splice(a.indexOf('--'), 0, '--approve-mcps')
    return a
  },
  files(cwd, mcp) {
    write(path.join(cwd, '.cursor', 'cli.json'), { permissions: { allow: mcp ? [`Mcp(${SERVER}:*)`] : [], deny: ['Shell(*)', 'Write(**)', 'Read(**)'] } })
    if (mcp) write(path.join(cwd, '.cursor', 'mcp.json'), server(mcp))
  },
}

/**
 * `grok -p --output-format streaming-messages-json`, with `--tools search_tool,use_tool`: grok's allowlist of built-in tools, so it has no file, shell or web tool at all, only the two meta-tools it reaches MCP servers
 * through (an empty `--tools` is ignored by 2.0.x, and `--tools none` names no tool, so it removes nothing). `--deny Edit` and `--deny Bash` back that up. `--trust` lets grok read the project `.mcp.json` of the temp folder.
 * ponytail: grok also merges the owner's own MCP servers (`~/.grok/config.toml`, `~/.claude.json`, `~/.cursor/mcp.json`); there is no flag to leave them out, so client.ts fails the turn on any call to a server but Tabs (foreignTool).
 */
export const grokChat: ChatCli = {
  id: 'grok',
  name: 'Grok',
  signedOut: 'Grok is not signed in. Run grok login in Terminal.',
  limit: 'Grok usage limit reached.',
  missing: GROK_MISSING,
  bin: () => resolveGrok(),
  env: () => grokEnv(process.env),
  async argv(_bin, o) {
    const model = pick(o.model, 'default', 'Grok')
    return ['-p', '--output-format', 'streaming-messages-json', '--cwd', o.cwd, ...(o.mcp ? ['--trust'] : []), '--tools', 'search_tool,use_tool', '--no-subagents', '--no-memory', '--no-plan', '--deny', 'Edit', '--deny', 'Bash', ...(model ? ['--model', model] : []), '--', o.prompt]
  },
  files(cwd, mcp) {
    if (mcp) write(path.join(cwd, '.mcp.json'), server(mcp))
  },
}
