import { isKnownCommand } from '@boathouse/protocol'
import type { Rec } from './store.js'

/** What an owner's typed message becomes in a Claude Code session. `chat`: ordinary words (a path like `/home/x is it` or an unknown `/word` too, as in Claude Code). `run`: a slash command the CLI runs now (idle). `hold`: a slash command behind a running turn. */
export type SlashRoute = 'chat' | 'run' | 'hold'

/** The command names this session knows: what Claude Code reported (commands, skills), by name. */
export const knownCommands = (s: Pick<Rec, 'caps'>): string[] => [...(s.caps?.commands ?? []).map((c) => c.name), ...(s.caps?.skills ?? [])]

/** Codex's one command of its own here: `thread/compact/start` (codex-cli/query.ts), so it goes alone, between turns, never folded into a running one. */
export const isCodexCompact = (s: Pick<Rec, 'engine'>, text: string): boolean => s.engine === 'codex' && /^\/compact\s*$/.test(text)

/**
 * Claude Code runs a slash command only when it is the whole message and the turn is over: typed mid-turn it is queued and runs when the turn ends, never attached to the running turn as the user's words
 * (the CLI's own mid-turn drain skips slash text; this keeps it out of its queue altogether, so the order and the "queued" row are ours). Words with files riding along are chat: the CLI cannot take a command with attachments.
 */
export function routeSlash(text: string, known: Iterable<string>, running: boolean, withFiles = false): SlashRoute {
  if (withFiles || !isKnownCommand(text, known)) return 'chat'
  return running ? 'hold' : 'run'
}
