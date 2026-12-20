/** A leaf module (no imports): botwake, delegate and endsession all reach the helper-stop hook through it, so the import cycle botwake -> machines -> automove -> runner -> delegate -> botwake cannot read it before it exists. */
import type { Ctx } from '../../ctx.js'
export const ownerStop: { helpers?: (ctx: Ctx, id: string) => Promise<void> } = {}
