import { createContext, useContext } from 'react'

/** Set inside a split-screen tile; null when the chat is shown full. Window-level shortcuts and bus events act only in the focused tile. */
export interface TileInfo { focused: boolean; close(): void; minimize(): void; popOut(): void }
export const TileCtx = createContext<TileInfo | null>(null)
export const useTile = () => useContext(TileCtx)
