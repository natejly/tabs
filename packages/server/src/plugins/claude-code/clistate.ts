import type { Ctx } from '../../ctx.js'

/** The claude-plan plugin fills this (it reads `claude auth status`); kept apart from ownerstart.ts so claude-plan does not import the runner and the gate. */
export const claudeCli: { state?: (ctx: Ctx) => Promise<boolean> } = {}
export const setClaudeCliState = (f: typeof claudeCli.state): void => void (claudeCli.state = f)

const changeSubs = new Set<() => void>()
/** The start box's engine list reads sign-in and install state; whoever changes it (a login ending, an account added) says so here and the cached list refreshes. Generic: any engine plugin may call it. */
export const engineChanged = (): void => { for (const f of changeSubs) { try { f() } catch { /* a listener must not break the caller */ } } }
export const onEngineChange = (f: () => void): (() => void) => (changeSubs.add(f), () => void changeSubs.delete(f))
