import type { PanelItem } from './panel'

/** What a plugin's palette action may do; the palette supplies the real implementations. */
export interface PaletteEnv {
  /** The Bot whose chat is open (undefined outside a chat). */
  agentId?: string
  select(id: string): void
  navigate(to: string): void
  openBeside(item: PanelItem, agentId?: string): void
  toast(msg: string): void
}
/** One row for the ⌘K palette's Actions, matched by its label like the built-in ones. */
export interface PaletteAction { id: string; label: string; run(env: PaletteEnv): Promise<void> | void }

// plugins/<id>/palette.ts exports `paletteActions` (read each time the palette opens, so it can list server data). No edit here to add a plugin's.
type Mod = { paletteActions?: () => Promise<PaletteAction[]> | PaletteAction[] }
const mods = Object.values(import.meta.glob<Mod>('../plugins/*/palette.ts', { eager: true }))

export async function loadPaletteActions(): Promise<PaletteAction[]> {
  const all = await Promise.all(mods.map(async (m) => { try { return (await m.paletteActions?.()) ?? [] } catch { return [] } }))
  return all.flat()
}
