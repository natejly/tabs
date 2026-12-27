// tabs mcp: where another agent on this computer reaches Tabs.
import { SETTINGS_PATHS } from '@boathouse/protocol'
import { CliError, out, printJson, type Conn, type Global } from './client.js'

export const MCP_USAGE = `tabs mcp url                  the MCP address for Claude Code, Codex or Cursor in your own terminal
  It answers on the computer that runs Tabs only. Make the token in the app: ${SETTINGS_PATHS.outsideAgents}.`

export const mcpUrl = (serverUrl: string): string => `http://127.0.0.1:${new URL(serverUrl).port || '80'}/mcp`

export async function mcp(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  if (argv[0] !== 'url') { out(MCP_USAGE); return argv[0] ? 2 : 0 }
  if (argv.length > 1) throw new CliError('`tabs mcp url` takes no more words.', 2)
  const url = mcpUrl((await c()).url)
  if (g.json) printJson({ url }); else out(url)
  return 0
}
