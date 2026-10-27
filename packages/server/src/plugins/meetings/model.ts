import type { Ctx } from '../../ctx.js'
import { NO_DASHES } from '../../prompt.js'
import { notesModel } from './prefs.js'

const SCHEMA = { type: 'object', properties: { markdown: { type: 'string' } }, required: ['markdown'], additionalProperties: false }

/** One structured model call returning markdown. */
export async function askMarkdown(ctx: Ctx, agentId: string, system: string, user: string, model = notesModel(ctx)): Promise<string> {
  let r: { markdown?: unknown }
  try {
    r = (await ctx.claude.review({ model, system: `${system}\n\n${NO_DASHES}`, user, schema: SCHEMA, agentId, source: 'meetings' })) as { markdown?: unknown }
  } catch (e) {
    // review() caps output at 4096 tokens; a cut-off reply is invalid JSON. Say so instead of surfacing a parse error.
    if (e instanceof SyntaxError) throw new Error('The notes came out too long for the model to finish. Shorten your rough notes and try Regenerate')
    throw e
  }
  if (typeof r?.markdown !== 'string' || !r.markdown.trim()) throw new Error('The model returned no notes')
  return r.markdown
}

/** Spoken text can contain anything, including a closing tag: defang it so it cannot end the data block early. */
export const data = (t: string) => `<transcript>\n${t.replace(/<\/?\s*transcript/gi, '< transcript')}\n</transcript>`

/** The newest lines that fit in `max` chars, oldest first. */
export const lastChars = (lines: string[], max: number): string[] => {
  let n = 0, i = lines.length
  while (i > 0 && n + lines[i - 1]!.length + 1 <= max) n += lines[--i]!.length + 1
  return lines.slice(i)
}
