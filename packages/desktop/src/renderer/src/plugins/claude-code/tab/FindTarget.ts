import { createContext } from 'react'
/** The row the find bar is showing: a fold that holds it opens. */
export const FindTarget = createContext<number | null>(null)
