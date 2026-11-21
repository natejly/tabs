import type { Ctx } from '../ctx.js'

/** Every plugin's `health` hook as `{ plugins: { <id>: ... } }`, or `{}` when none reports. A throwing hook is skipped. */
export function pluginHealth(ctx: Ctx): { plugins?: Record<string, unknown> } {
  const plugins: Record<string, unknown> = {}
  for (const p of ctx.plugins.list()) {
    try { const h = p.health?.(ctx); if (h) plugins[p.id] = h } catch { /* a broken hook must not break /health */ }
  }
  return Object.keys(plugins).length ? { plugins } : {}
}
