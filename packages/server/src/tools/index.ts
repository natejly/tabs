import type { ToolParam } from '../claude.js'
import { boxTools } from './box.js'
import { conversationTools } from './conversation.js'
import { documentTools } from './documents.js'
import { hostTools } from './host.js'
import { memoryTools } from './memory.js'
import { routineTools } from './routines.js'
import { subagentTools } from './subagent.js'
import type { ToolDef } from './types.js'

/** Fixed order so the tools prefix stays byte-stable (prompt caching). */
export function toolSet(child = false): ToolDef[] {
  return child ? [...boxTools, ...memoryTools, ...conversationTools] : [...boxTools, ...hostTools, ...memoryTools, ...conversationTools, ...routineTools, ...subagentTools, ...documentTools]
}

/** Claude tool params: our strict client tools plus Anthropic's server-side web tools. */
export function toolParams(defs: ToolDef[]): ToolParam[] {
  return [
    ...defs.map(
      (d): ToolParam => ({
        name: d.name,
        description: d.description,
        strict: true,
        input_schema: { type: 'object', properties: d.properties, required: d.required, additionalProperties: false },
      }),
    ),
    { type: 'web_search_20260209', name: 'web_search' },
    { type: 'web_fetch_20260209', name: 'web_fetch' },
  ]
}
