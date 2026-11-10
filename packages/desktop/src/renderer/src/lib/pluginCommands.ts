import type { Command } from './commands'

// plugins/<id>/slash.ts exports `commands`: slash commands that join the built-in ones. No edit here to add a plugin's.
type Mod = { commands?: Command[] }
function mods(): Mod[] {
  // @ts-ignore tsc without vite/client types, and node tests (no glob) fall back to none
  try { return Object.values(import.meta.glob<Mod>('../plugins/*/slash.ts', { eager: true })) } catch { return [] }
}
export const pluginCommands: Command[] = mods().flatMap((m) => m.commands ?? [])
