import type { Settings } from '@boathouse/protocol'
import type { PanelItem } from './panel'

/** What a plugin's ⌘K command may do; ⌘K supplies the real implementations. */
export interface PaletteEnv {
  /** The Bot whose chat is open (undefined outside a chat). */
  agentId?: string
  select(id: string, o?: { open?: boolean }): void
  navigate(to: string): void
  openBeside(item: PanelItem, agentId?: string): void
  toast(msg: string): void
  /** The Bot a command with no open chat should use (the selected one, else the first live one). */
  homeBotId?: string
  settings: Settings
  patchSettings(p: Partial<Settings>): Promise<unknown>
}
/** One ⌘K command, matched by its label like the built-in ones. */
export interface PaletteAction {
  id: string; label: string
  /** Grey line under the label (the kind of thing it acts on). */
  detail?: string
  /** Extra words that find it. */
  keywords?: string
  /** A searchable submenu: picking this row fills the box with `> <drill>`, which lists the actions whose labels start with it; those options also match at the root. `run` is never called. */
  drill?: string
  run(env: PaletteEnv): Promise<void> | void
}

// plugins/<id>/palette.ts exports `paletteActions` (read each time ⌘K opens, so it can list server data). No edit here to add a plugin's.
type Mod = { paletteActions?: () => Promise<PaletteAction[]> | PaletteAction[] }
const mods = Object.values(import.meta.glob<Mod>('../plugins/*/palette.ts', { eager: true }))

export async function loadPaletteActions(): Promise<PaletteAction[]> {
  const all = await Promise.all(mods.map(async (m) => { try { return (await m.paletteActions?.()) ?? [] } catch { return [] } }))
  return all.flat()
}
