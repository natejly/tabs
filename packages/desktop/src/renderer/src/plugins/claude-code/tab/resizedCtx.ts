import { createContext } from 'react'

/** Called when the owner resizes a command's output, before it takes the new height. */
export const Resized = createContext<(() => void) | undefined>(undefined)
