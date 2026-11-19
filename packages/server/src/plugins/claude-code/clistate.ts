import type { Ctx } from '../../ctx.js'

/** The claude-plan plugin fills this (it reads `claude auth status`); kept apart from ownerstart.ts so claude-plan does not import the runner and the gate. */
export const claudeCli: { state?: (ctx: Ctx) => Promise<boolean> } = {}
export const setClaudeCliState = (f: typeof claudeCli.state): void => void (claudeCli.state = f)
