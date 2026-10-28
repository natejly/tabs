import type { CodePermissions } from '@boathouse/protocol'

/**
 * Configured permission mode -> the CLI's --permission-mode. Never bypassPermissions: not for 'skipPermissions' either.
 * ponytail: 'allowed' (a tool allowlist) has no CLI flag equivalent here, so it runs as 'default' and the owner approves in the terminal.
 */
export const CLI_MODE: Record<CodePermissions['mode'], 'default' | 'acceptEdits'> = { ask: 'default', auto: 'acceptEdits', allowed: 'default' }

/** Interactive `claude` argv: the prompt is the positional argument, so the TUI starts working at once. */
export function claudeArgs(o: { prompt: string; mode: CodePermissions['mode']; model?: string; cont?: boolean; resume?: string; settings?: string; addDirs?: string[] }): string[] {
  const again = o.resume && /^[\w-]{8,64}$/.test(o.resume) ? ['--resume', o.resume] : o.cont ? ['--continue'] : []
  const args = ['--permission-mode', CLI_MODE[o.mode] ?? 'default', ...(o.model ? ['--model', o.model] : []), ...again, ...(o.addDirs ?? []).flatMap((d) => ['--add-dir', d]), ...(o.settings ? ['--settings', o.settings] : []), '--', o.prompt]
  assertSafeArgs(args)
  return args
}

/** Same anti-goal as the SDK path's assertSafe, for argv. */
export function assertSafeArgs(args: string[]): void {
  const head = args.slice(0, args.indexOf('--') < 0 ? args.length : args.indexOf('--'))
  if (head.some((a) => /dangerously-skip-permissions|allow-dangerously|bypassPermissions/i.test(a))) throw new Error('bypassPermissions is not allowed')
}
