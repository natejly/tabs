import { createContext, useContext } from 'react'

/** Set inside every workbench pane (a lone pane has `solo`). Window-level shortcuts and bus events act only in the focused tile. */
export interface TileInfo { focused: boolean; /** The only pane on screen: the chat keeps its plain header. */ solo: boolean; /** An old thread: history only, no composer. */ readOnly?: boolean; close(): void; popOut(): void }
export const TileCtx = createContext<TileInfo | null>(null)
export const useTile = () => useContext(TileCtx)
