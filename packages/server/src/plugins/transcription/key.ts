import type { Ctx } from '../../ctx.js'

/** Pasted OpenAI keys are gone: transcription runs on local whisper. Kept so callers need no key branch. */
export const getOpenAiKey = (_ctx: Ctx): string | undefined => undefined
