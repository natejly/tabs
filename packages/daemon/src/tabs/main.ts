// The `tabs` command: drive a Tabs server from a terminal. Bundled with the app; `tabs install` puts it on PATH.
import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { existsSync, realpathSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveDataRoot } from '@tabs/protocol/dataroot'
import { CliError, connect, err, out, type Conn, type Global } from './client.js'
import { entryOf, install, uninstall } from './install.js'
import { browser, doctor, DOCTOR_USAGE, feedback, theme, trace, triage } from './misc.js'
import { PROJECT_USAGE, project } from './project.js'
import { mcp, MCP_USAGE } from './mcp.js'
import { openFolder, pair, serve, SERVE_USAGE, status, up } from './serve.js'
import { THREAD_USAGE, thread } from './thread.js'
import { usage, USAGE_USAGE } from './usage.js'
import { workflow, WORKFLOW_USAGE } from './workflow.js'

export const USAGE = `tabs: drive Tabs from a terminal.

  tabs .  |  tabs app [dir]      open a folder in the Tabs app
  tabs serve | up | status | pair   run a server without the app, open it to your tailnet, check on it
  tabs thread ...               start, message, show and list coding sessions
  tabs mcp url                  the address another agent uses to reach Tabs over MCP
  tabs project ...              list, add, rename and remove project folders
  tabs usage limits|tokens|cost   spend and quota as JSON
  tabs workflow list|show|run|answer|cancel|resume|logs|signal|signal-all|store ...   durable workflows: runs, questions, logs, the shared store (Labs)
  tabs doctor [--fix]           check this install; compact the database
  tabs trace summary            latency and failures of tool calls
  tabs theme list|set|show|clear  publish a theme and switch every window to it
  tabs feedback send|list       notes for yourself or a triage agent (local only)
  tabs browser open <url>       open a page in a Bot's browser
  tabs browser setup            download Chromium on the server computer
  tabs triage                   hand the checks above to Claude Code or Codex
  tabs install | uninstall      put this command on your PATH

Everywhere: --json  --url <server>  --data-root <dir>   (or TABS_URL, TABS_DATA_ROOT). Run a command without arguments for its help.
`

const HELP: Record<string, string> = { serve: SERVE_USAGE, up: SERVE_USAGE, status: SERVE_USAGE, pair: SERVE_USAGE, app: SERVE_USAGE, thread: THREAD_USAGE, project: PROJECT_USAGE, usage: USAGE_USAGE, workflow: WORKFLOW_USAGE, mcp: MCP_USAGE, doctor: DOCTOR_USAGE }

/** --json, --url and --data-root can sit anywhere in the line. */
export function splitGlobal(argv: readonly string[]): { g: Global; rest: string[] } | { error: string } {
  const g: Global = {}, rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--json') g.json = true
    else if (a === '--url' || a === '--data-root') { const v = argv[++i]; if (!v || v.startsWith('--')) return { error: `${a} needs a value.` }; if (a === '--url') g.url = v; else g.dataRoot = v }
    else if (a.startsWith('--url=')) g.url = a.slice(6)
    else if (a.startsWith('--data-root=')) g.dataRoot = a.slice(12)
    else rest.push(a)
  }
  return { g, rest }
}

export async function main(argv: readonly string[], here = import.meta.url): Promise<number> {
  if (Number(process.versions.node.split('.')[0]) < 22) { err(`tabs needs Node 22 or newer (this is ${process.version}).`); return 2 }
  const s = splitGlobal(argv)
  if ('error' in s) { err(s.error); return 2 }
  const { g, rest } = s
  const [cmd, ...a] = rest
  const dataRoot = g.dataRoot ?? resolveDataRoot()
  const c = (): Promise<Conn> => connect(g)
  if (cmd && (a.includes('--help') || a.includes('-h'))) { out(HELP[cmd] ?? USAGE); return 0 }
  try {
    switch (cmd) {
      case undefined: case 'help': case '-h': case '--help': out(USAGE); return 0
      case '.': case 'app': return await openFolder(cmd === '.' ? '.' : a[0] ?? '.', g)
      case 'serve': return await serve(a, g, fileURLToPath(here))
      case 'up': return await up(a, g, fileURLToPath(here))
      case 'status': return await status(g)
      case 'pair': return await pair(a, g, c)
      case 'thread': case 't': return await thread(a, g, c)
      case 'project': case 'projects': return await project(a, g, c)
      case 'usage': return await usage(a, g, c)
      case 'mcp': return await mcp(a, g, c)
      case 'workflow': case 'workflows': return await workflow(a, g, c)
      case 'doctor': if (a[0] === 'help') { out(DOCTOR_USAGE); return 0 } return await doctor(a, g, c, dataRoot)
      case 'trace': return await trace(a, g, c)
      case 'theme': return await theme(a, g, c)
      case 'feedback': return await feedback(a, g, c)
      case 'browser': return await browser(a, g, c)
      case 'triage': return await triage(a, g, dataRoot)
      case 'install': return install(a, g, entryOf(here))
      case 'uninstall': return uninstall()
      default:
        if (cmd.startsWith('.') || cmd.startsWith('/') || cmd.startsWith('~') || (existsSync(cmd) && statSync(cmd).isDirectory())) return await openFolder(cmd, g) // `tabs ~/code/app`
        err(`Unknown command "${cmd}".\n\n${USAGE}`)
        return 2
    }
  } catch (e) {
    if (e instanceof CliError) { err(e.message); return e.code }
    throw e
  }
}

const isMain = (): boolean => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false } } // realpath: a symlinked or /var -> /private/var path still counts
if (isMain()) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { err(`tabs: ${(e as Error).message}`); process.exit(1) })
}
