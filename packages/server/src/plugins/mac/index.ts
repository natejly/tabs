import type { PluginManifest } from '../types.js'
import { computersBlock, computersNow } from './computers.js'
import { shExec, zshExec } from './exec.js'
import { hostTools } from './tools.js'

const mac: PluginManifest = {
  id: 'mac',
  capabilities: ['host_shell', 'gate'],
  childExcluded: true,
  name: 'Computers (terminal and files)',
  icon: 'laptop',
  version: '1.0.0',
  description: "Run commands and read or write files on the owner's paired computers (Cloud, Local, or any by name), with approval",
  tools: hostTools,
  hot: ['host_shell'], // 57 calls in 19 days, each behind a tool_search hop
  outbound: [],
  // File contents are not the owner's words: a read taints the turn like web_fetch. Listings and shell stay as they were.
  untrusted: ['host_read_file', 'host_read_pdf'],
  defaultEnabled: true,
  coreSection: 'Computers', // listed under Core in Settings; keeps its own per-Bot switch
  requires: 'mac',
  consumes: ['local-exec'],
  provides: [
    { slot: 'local-exec', id: 'zsh', label: 'zsh on macOS', platforms: ['darwin'], impl: zshExec },
    { slot: 'local-exec', id: 'sh', label: 'sh on Linux', platforms: ['linux'], impl: shExec },
  ],
  notes: async (ctx, agent, m, has) => { const text = m.owner && has('host_shell') ? computersNow(ctx, agent) : undefined; return text ? { text } : undefined },
  context: (ctx, agent, has) => (has('host_shell') ? computersBlock(ctx, agent) : undefined),
}
export default mac
