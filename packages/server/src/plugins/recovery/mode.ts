import type { Ctx } from '../../ctx.js'

// A leaf (type imports only): the coding runner reads it, and this plugin's index imports the runner.
export type AutoResume = 'ask' | 'auto'
export const settings = (ctx: Ctx) => ctx.store<{ id: string; autoResume?: AutoResume }>('recovery_settings')
export const autoResumeOf = (ctx: Ctx): AutoResume => (settings(ctx).get('main')?.autoResume === 'ask' ? 'ask' : 'auto') // an install that stored a value keeps it; unset resumes on its own (mayAuto still holds back 'careful')
/** Unattended work needs an autonomy level that lets the Bot decide; 'careful' leaves it for the owner. */
export const mayAuto = (ctx: Ctx): boolean => autoResumeOf(ctx) === 'auto' && ctx.settings.get().autonomy !== 'careful'
