/** Hard limits for BUI specs. Enforced by parseBui (and again by the renderer); table rows by the renderer. */
export const MAX_SPEC = 64 * 1024 // chars of source
export const MAX_STATEMENTS = 400
export const MAX_NODES = 1500 // elements + operators/calls/refs in the expanded tree (literals are free)
export const MAX_DEPTH = 16 // nested elements
export const MAX_EXPR_DEPTH = 64 // nested expression syntax within one statement
export const MAX_STRING = 4096
export const MAX_TABLE_ROWS = 500
export const MAX_WARNINGS = 50
export const FALLBACK_CHARS = 600
export const MAX_CALLS = 50_000 // function calls per render
export const EVAL_MS = 50 // wall clock per render
