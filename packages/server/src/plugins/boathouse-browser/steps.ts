import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { Browsing } from '../chromectl/browsing.js'

/** The Bot's recent browser steps in plain words (the Browser tab's timeline). Own instance: never the Chrome extension's. */
const per = new CtxWeakMap<Browsing>()
export const stepsFor = (ctx: Ctx): Browsing => per.get(ctx) ?? per.set(ctx, new Browsing()).get(ctx)!
