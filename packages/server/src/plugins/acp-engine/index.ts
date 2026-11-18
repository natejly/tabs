import { execFileSync } from 'node:child_process'
import type { CodeEngineId } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import { killGroup } from '../opencode/cli.js'
import type { PluginManifest } from '../types.js'
import { acpQuery, deps } from './query.js'

/**
 * SPIKE (docs/acp-engine.md): one engine for any Agent Client Protocol agent. The plugin is in BUILTIN but off by default and hidden, and `acp` is not in protocol's CODE_ENGINES,
 * so no Bot or session can select it yet. To ship it: 'acp' in CODE_ENGINES/CODE_ENGINE_LABELS, a settings page for the agent command, the exact isProcess check.
 */
registerEngine({
  id: 'acp' as CodeEngineId,
  hint: 'Boathouse asks the owner before each tool call the agent makes, so every shell call is a separate approval card. Combine related checks into ONE shell command instead of several.',
  admit(ctx) {
    if (ctx.plugins.isOff('acp-engine')) throw new HttpError(409, 'The ACP engine is off. Turn it on from Settings > Connections > Apps, or change the coding engine.')
    if (!deps.resolve()) throw new HttpError(409, 'No ACP agent is configured.')
  },
  query: acpQuery,
  kill: killGroup,
  isProcess: (pid) => { try { return /acp|opencode|gemini|codex/i.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' })) } catch { return false } }, // ponytail: pid-reuse guard by command name; the configured command's basename is the exact check once the setting exists
})

const acp: PluginManifest = {
  id: 'acp-engine',
  name: 'ACP agents',
  icon: 'code',
  version: '0.1.0',
  description: 'Run coding sessions on any Agent Client Protocol agent, with Boathouse approvals',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  suggestable: false,
}
export default acp
