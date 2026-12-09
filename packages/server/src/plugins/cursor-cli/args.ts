/** The flags `cursor-agent --help` lists (cli.ts helpFlags); undefined = unknown, so the documented flags go through as they are. */
export interface HelpFlags { trust: boolean; workspace: boolean; force: boolean; yolo: boolean; /** `--mode ask|plan`: the read-only modes. */ mode: boolean; /** `--approve-mcps`: only chat reads it (the Tabs MCP server of a chat turn); the coding engine never passes it. */ approveMcps?: boolean }

/** `ask`: read-only (`--mode ask`). `default`: Cursor's own print-mode default (no --mode, no --force): edits apply, shell is rejected unless the owner's own Cursor allowlist permits it. `force`: runs everything. */
export type Access = 'ask' | 'default' | 'force'

export interface ArgsIn { prompt: string; model?: string; resumeId?: string; access?: Access; help?: HelpFlags; cwd: string }

/** A read-only run needs the CLI's `--mode`; one whose help lists none cannot be made read-only, so it is refused rather than run with writes. Unknown help passes the documented flag. */
export const cannotRunReadOnly = (help: HelpFlags | undefined, access: Access): boolean => access === 'ask' && !!help && !help.mode

/**
 * argv for one print-mode turn. `--trust`, `--workspace` and `--mode` need the help to list them (older versions reject unknown flags); `--force` falls back to its `--yolo` alias.
 * The prompt follows `--`, so a prompt that starts with a dash is still words. The child's cwd is the session folder as well.
 */
export function buildArgs(a: ArgsIn): string[] {
  const out = ['-p', '--output-format', 'stream-json']
  if (a.help?.trust) out.push('--trust')
  if (a.help?.workspace) out.push('--workspace', a.cwd)
  if (a.access === 'ask' && (!a.help || a.help.mode)) out.push('--mode', 'ask')
  if (a.model) out.push('--model', a.model)
  if (a.resumeId) out.push('--resume', a.resumeId)
  if (a.access === 'force') {
    if (!a.help || a.help.force) out.push('--force')
    else if (a.help.yolo) out.push('--yolo')
  }
  out.push('--', a.prompt)
  return out
}
