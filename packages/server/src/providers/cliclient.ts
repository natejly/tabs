import type { ClaudeClient } from '../claude.js'

/** Filled by the Claude plan plugin when it starts; the router reads it per call. Undefined until then. */
let cur: ClaudeClient | undefined
export const setCliClient = (c: ClaudeClient | undefined): void => { cur = c }
export const cliClient = (): ClaudeClient | undefined => cur
