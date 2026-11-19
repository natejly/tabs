import { fallbackPresentation } from '../../present.js'
import type { ToolDef } from '../../tools/types.js'

/** Third-party tool card: server first, then the input as readable fields (secret-looking keys hidden by the fallback). */
export const presentMcp = (server: string, tool: string): NonNullable<ToolDef['present']> => async (_ctx, i) => {
  const p = fallbackPresentation(tool, i, `Run "${tool}" on ${server}?`)
  return { ...p, fields: [{ label: 'Server', value: server }, ...(p.fields ?? [])] }
}
