/** What a plugin's Ctx may expose (docs/research/plugin-architecture-refactor-1102.md §3). Never includes a settings:safety capability: safety keys are owner-only. */
export type Capability =
  | 'net' | 'net:google' | 'host_shell' | 'box' | 'fs:files' | 'fs:dataRoot'
  | 'credentials' | 'vault:resolve' | 'db:own' | 'inbox' | 'triggers'
  | 'threads' | 'loop:runTurn' | 'settings:own'
  /** `ctx.gate` (ask/settle/runOwnerTool). Built-ins only: a package cannot declare capabilities. */
  | 'gate'

/** Plugin-owned settings, stored under `settings.plugins[id]`. Never safety keys (the server rejects those at boot). `legacy` = the flat top-level Settings key this field used to live in: migration source and dual read/write mirror (so an older app build keeps working). */
export interface SettingsSchema {
  /** `desc`: one sentence under the label in the generic Settings renderer. `device: true`: a paired device (the phone) may change it through PUT /api/settings. Default owner-only, so set it only for a value that cannot widen trust (no command, path, host, key, allowlist or send/execute switch). */
  fields: Array<(
    | { key: string; kind: 'toggle'; label: string; desc?: string; default: boolean; legacy?: string }
    | { key: string; kind: 'select'; label: string; desc?: string; options: { value: string; label: string }[]; default: string; legacy?: string }
    | { key: string; kind: 'number'; label: string; desc?: string; min: number; max: number; default: number; legacy?: string }
    /** A secret (an API key): the server stores it sealed; the renderer shows a password box and never the value. */
    | { key: string; kind: 'secret'; label: string; desc?: string; default: ''; legacy?: string }
    | { key: string; kind: 'text'; label: string; desc?: string; default: string; multiline?: boolean; legacy?: string }
  ) & { device?: boolean }>
  /** Keys hidden unless Dev mode is on. */
  devOnly?: string[]
  /** Keys this plugin no longer has. A stored value or an older client that still sends one is dropped, not refused. */
  gone?: string[]
}

/** Portable card: a generalisation of iOS WidgetCardModel (title/chip/lines/rows/actions). */
export interface CardModel {
  title: string; chip?: string; lines: string[]
  rows: { id: string; title: string; detail?: string; done?: boolean; toggle?: CardAction }[]
  actions: CardAction[]
}
export interface CardAction { label: string; action: string; input?: Record<string, unknown>; primary?: boolean; textKey?: string; url?: string; confirm?: boolean }
export interface CardSpec { model(data: unknown, state?: string): CardModel | undefined }
