/// <reference types="vite/client" />
import type { InboxItem } from '@boathouse/protocol'

/** How a plugin dresses its own Inbox rows: a state chip and a cleaner title. Core never names a plugin. */
export interface InboxRowMeta { chip?: { label: string; tone?: 'ok' | 'warn' | 'bad' | 'info' }; title?: string }
type Mod = { inboxRow?: (i: InboxItem) => InboxRowMeta | undefined }

/** First meta any module returns for the item. Pure, so it is tested without vite. */
export const rowMetaFrom = (mods: Mod[], i: InboxItem): InboxRowMeta | undefined => { for (const m of mods) { const r = m.inboxRow?.(i); if (r) return r } return undefined }

// One folder per plugin: plugins/<plugin>/inboxRow.ts exports `inboxRow`. import.meta.glob is vite-only; node (tests) has no plugins here.
let loaded: Mod[] | undefined
// @ts-ignore server tsc reaches this file without vite/client types
const load = (): Mod[] => (loaded ??= (() => { try { return Object.values(import.meta.glob<Mod>('../plugins/*/inboxRow.ts', { eager: true })) } catch { return [] } })())
export const inboxRowMeta = (i: InboxItem): InboxRowMeta | undefined => rowMetaFrom(load(), i)
