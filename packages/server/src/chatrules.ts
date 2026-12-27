import path from 'node:path'
import type { ChatRule, Surface } from '@boathouse/protocol'
import { isDestructive, parse } from './destructive.js'
import { uid } from './util.js'

export interface Scope { pattern?: string; label: string; /** The folder (and computer) the rule is for: `make build` approved in one folder says nothing about another. */ folder?: string }

const RISKY_NAME = /send|pay|purchase|delete|remove|trash|charge|transfer|spend|push|publish|deploy|post|email|reply|forward|share|upload|login|password|secret|token|credential|vault/i
const RISKY_PROG = new Set('rm rmdir mv dd chmod chown sudo su doas curl wget ssh scp sftp rsync nc ncat telnet security osascript kill killall pkill launchctl defaults crontab sh bash zsh dash ksh eval exec xargs env open shutdown reboot vercel fly flyctl netlify wrangler firebase heroku eas aws gcloud az doctl railway supabase pulumi twine gh time timeout nice nohup command builtin ionice busybox xcrun caffeinate stdbuf watch'.split(' '))
/** Run arbitrary code (a script file the bot can write first, or awk's system()) or write files: a rule on the program would cover anything. */
const NEVER = new Set('node python python3 ruby perl php lua Rscript deno awk gawk mawk nawk tee cp tar find'.split(' '))
const PM = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const PM_RISKY = new Set('publish unpublish deprecate login logout adduser token owner dist-tag exec dlx x'.split(' '))
/** Programs whose first argument is a subcommand (the rule is program + subcommand); value = subcommands that are never rememberable. */
const SUBS: Record<string, string> = {
  git: 'push reset clean rebase filter-branch update-ref gc prune restore apply rm mv worktree am submodule', npm: '', pnpm: '', yarn: '', bun: '', cargo: 'publish login owner yank install', go: 'install',
  docker: 'run exec rm rmi system volume push login', kubectl: 'apply delete exec create patch replace scale rollout drain', make: '', swift: '', xcodebuild: '', brew: 'install uninstall',
  pip: 'install uninstall', pip3: 'install uninstall', uv: 'publish', poetry: 'publish', gradle: '', mvn: '', dotnet: '', terraform: 'apply destroy', deno: 'run eval install',
}
const RISKY_ARG = /deploy|publish|release|push|upload|prod|login|secret|token/i
const TOKEN = /\b(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|xox[bpa]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._~+/-]{20,})/
const SECRETY = /\.env|\.pem|\.key|id_rsa|\.ssh|\.aws|credentials/i
const SHELLY = /[;|&\n`<>]|\$\(/ // compound, substitution, redirect, process substitution, background

const display = (toolName: string): string => (toolName.startsWith('claude_code.') ? `Claude Code ${toolName.slice(12)}` : toolName)

/** What "always approve in this chat" would remember for this call; undefined = never rememberable (risky). `cwd`: where the caller runs it, when the input does not say. Pure. */
export function scopeFor(toolName: string, input: Record<string, unknown>, surface: Surface, cwd?: string): Scope | undefined {
  const s = programScope(toolName, input, surface)
  if (!s) return undefined
  const given = typeof input.cwd === 'string' && input.cwd ? input.cwd : ''
  const at = given ? path.resolve(cwd ?? '/', given) : cwd
  const folder = [typeof input.machine === 'string' ? input.machine : '', at].filter(Boolean).join(':')
  return folder ? { ...s, folder, label: `${s.label} in ${folder}` } : s
}

function programScope(toolName: string, input: Record<string, unknown>, surface: Surface): Scope | undefined {
  if (surface === 'outbound' || RISKY_NAME.test(toolName) || /ExitPlanMode|AskUserQuestion/.test(toolName)) return undefined // no blanket rule for plans or questions
  const cmd = input.command
  if (typeof cmd !== 'string') return { label: display(toolName) }
  const argv = parse(cmd)
  if (argv.length !== 1 || SHELLY.test(cmd) || isDestructive(cmd) || TOKEN.test(cmd)) return undefined
  const [prog, ...args] = argv[0]!
  if (!prog || /^[A-Za-z_]\w*=/.test(prog) || prog.includes('/')) return undefined
  if (args.some((a) => a.startsWith('/') || a.startsWith('~') || /=[/~]/.test(a) || a.includes('..') || SECRETY.test(a))) return undefined
  if (RISKY_PROG.has(prog) || NEVER.has(prog) || ['npx', 'pnpx', 'bunx'].includes(prog)) return undefined
  if (prog === 'sed' && args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a))) return undefined // edits files in place
  if (!(prog in SUBS)) return { pattern: prog, label: `${display(toolName)}: ${prog}*` }
  const sub = args[0]
  if (!sub || sub.startsWith('-') || SUBS[prog]!.split(' ').includes(sub) || (PM.has(prog) && PM_RISKY.has(sub))) return undefined // ponytail: a leading flag (git -c, pnpm --filter) is never rememberable
  const rest = args.slice(1)
  if (prog === 'bun' && !(sub === 'test' || (sub === 'run' && rest[0] && !rest[0].includes('.')))) return undefined // `bun x.ts` runs a file
  if ((PM.has(prog) || prog === 'make') && args.some((a) => RISKY_ARG.test(a))) return undefined
  if (PM.has(prog) && (sub === 'run' || sub === 'run-script')) { // the script is part of the rule: `pnpm run test` must not cover `pnpm run deploy`
    const script = rest.find((a) => !a.startsWith('-'))
    return script ? { pattern: `${prog} run ${script}`, label: `${display(toolName)}: ${prog} run ${script}*` } : undefined
  }
  if (prog === 'git') {
    const has = (...f: string[]) => rest.some((a) => f.includes(a))
    if (rest.some((a) => /^--(output|ext-diff|upload-pack|receive-pack|exec)/.test(a))) return undefined
    if ((sub === 'branch' && has('-d', '-D', '--delete')) || (sub === 'checkout' && (has('--', '-f', '.', '--force'))) || (sub === 'stash' && (rest[0] === 'drop' || rest[0] === 'clear')) || (sub === 'tag' && has('-d', '--delete'))
      || (sub === 'remote' && ['add', 'set-url', 'remove', 'rm'].includes(rest[0] ?? '')) || (sub === 'config' && !has('--get', '--list', '-l', '--get-all')) || (sub === 'commit' && has('--amend'))) return undefined
  }
  const pattern = `${path.basename(prog)} ${sub}`
  return { pattern, label: `${display(toolName)}: ${pattern}*` }
}

/** The owner's "always approve in this chat" choices. In memory (a restart forgets), keyed by `${transcriptAgentId}:${sessionId}`. */
export class ChatRules {
  private rules = new Map<string, ChatRule[]>()
  list = (chat: string): ChatRule[] => this.rules.get(chat) ?? []
  match = (chat: string, botId: string, toolName: string, s: Scope): ChatRule | undefined => this.list(chat).find((r) => r.botId === botId && r.toolName === toolName && r.pattern === s.pattern && r.folder === s.folder)
  add(chat: string, botId: string, toolName: string, s: Scope): ChatRule {
    const had = this.match(chat, botId, toolName, s)
    if (had) return had
    const r: ChatRule = { id: uid(), botId, toolName, ...(s.pattern ? { pattern: s.pattern } : {}), ...(s.folder ? { folder: s.folder } : {}), label: s.label, createdAt: Date.now() }
    this.rules.set(chat, [...this.list(chat), r])
    return r
  }
  /** The Bot was deleted: drop its rules, and every rule in its own chats. */
  forget(agentId: string): void {
    for (const [chat, l] of [...this.rules]) {
      if (chat.startsWith(`${agentId}:`)) this.rules.delete(chat)
      else this.rules.set(chat, l.filter((r) => r.botId !== agentId))
    }
  }
  revoke(chat: string, id: string): boolean {
    const l = this.list(chat), k = l.filter((r) => r.id !== id)
    this.rules.set(chat, k)
    return k.length !== l.length
  }
}
