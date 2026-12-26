import { createContext } from 'react'

/** The latest output of running calls, by call id (the stream's `output` frames). */
export const LiveOutput = createContext<Record<string, string>>({})
