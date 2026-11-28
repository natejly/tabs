import type { Ctx } from '../../ctx.js'
import { resolveKey } from '../../providers/keys.js'

/** The one place transcription learns the OpenAI key (stored encrypted key first, then env). */
export const getOpenAiKey = (ctx: Ctx): string | undefined => resolveKey(ctx, 'openai')?.key
